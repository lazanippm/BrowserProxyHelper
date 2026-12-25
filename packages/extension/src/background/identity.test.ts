import { compileRouting, parseSubscription, resolveConfig } from '@proxyhelper/core';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../storage/schema.ts';
import type { EngineState } from './engine.ts';
import { planIdentity, webRtcPolicyFor } from './identity.ts';
import { groupViews, statusView } from './views.ts';

const flag = (code: string) =>
  String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

const YAML = `
proxies:
  - { name: "${flag('JP')} 日本 01", type: http, server: 1.1.1.1, port: 8080 }
  - { name: "美国 纽约", type: http, server: 2.2.2.2, port: 8080 }
  - { name: "unknown-node", type: http, server: 3.3.3.3, port: 8080 }
proxy-groups:
  - { name: PROXY, type: select, proxies: ["${flag('JP')} 日本 01", "美国 纽约", "unknown-node", DIRECT] }
rules:
  - DOMAIN-SUFFIX,bank.example,DIRECT
  - DOMAIN,exact.example,DIRECT
  - DOMAIN-SUFFIX,video.example,PROXY
  - MATCH,PROXY
x-proxyhelper:
  identity:
    bindings:
      - { name: unknown-node, country: DE }
`;

function stateOf(options: {
  identity?: Partial<Settings['identity']>;
  settings?: Partial<Settings>;
  selected?: string;
  control?: EngineState['control'];
}): EngineState {
  const config = parseSubscription(YAML).value.config!;
  const effective = resolveConfig({ config, platform: 'chromium' }).value;
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    ...options.settings,
    identity: { ...DEFAULT_SETTINGS.identity, mode: 'auto', ...options.identity },
  };
  const compiled = compileRouting({
    config: effective,
    mode: settings.mode,
    state: { selected: options.selected ? { PROXY: options.selected } : {}, health: {} },
    ruleSets: {},
  });
  return {
    settings,
    profileKey: 'default',
    profile: null,
    usesPreset: false,
    config,
    effective,
    compiled,
    diagnostics: [],
    pac: '',
    hash: '',
    control: options.control ?? 'controlled_by_this_extension',
    appliedAt: null,
    credentials: new Map(),
  };
}

const zones = new Set(['Asia/Tokyo', 'America/New_York', 'Europe/Berlin', 'UTC']);
const plan = (state: EngineState) => planIdentity(state, { lookup: null, zones });

describe('planIdentity', () => {
  it('follows the exit node for the time zone, language and Accept-Language', () => {
    const result = plan(stateOf({}));
    expect(result.identity).toMatchObject({ source: 'name', country: 'JP' });
    expect(result.config).toEqual({ timezone: 'Asia/Tokyo', locales: ['ja-JP', 'ja'] });
    expect(result.acceptLanguage).toBe('ja-JP,ja;q=0.9');
  });

  it('updates the identity on exit changes and uses the city to choose the time zone', () => {
    expect(plan(stateOf({ selected: '美国 纽约' })).config).toEqual({
      timezone: 'America/New_York',
      locales: ['en-US', 'en'],
    });
  });

  it('gives profile bindings priority over node names', () => {
    expect(plan(stateOf({ selected: 'unknown-node' }))).toMatchObject({
      identity: { source: 'binding', country: 'DE' },
      config: { timezone: 'Europe/Berlin', locales: ['de-DE', 'de'] },
    });
  });

  it('keeps the real identity when disabled, connected directly or controlled by another extension', () => {
    expect(plan(stateOf({ identity: { mode: 'off' } })).config).toEqual({});
    expect(plan(stateOf({ settings: { mode: 'direct' } })).identity).toMatchObject({
      reason: 'direct',
    });
    expect(plan(stateOf({ settings: { enabled: false } })).config).toEqual({});
    expect(plan(stateOf({ control: 'controlled_by_other_extensions' })).config).toEqual({});
    expect(plan(stateOf({ selected: 'DIRECT' })).config).toEqual({});
  });

  it('supports a fixed identity independent of the exit and allows partial overrides', () => {
    const fixed = plan(
      stateOf({
        settings: { mode: 'direct' },
        identity: { mode: 'fixed', fixed: { country: 'DE' } },
      }),
    );
    expect(fixed.config).toEqual({ timezone: 'Europe/Berlin', locales: ['de-DE', 'de'] });
    const partial = plan(stateOf({ identity: { spoofLanguage: false, acceptLanguage: false } }));
    expect(partial.config).toEqual({ timezone: 'Asia/Tokyo' });
    expect(partial.acceptLanguage).toBeNull();
  });

  it('reports time zones with missing data files without breaking registration', () => {
    const result = planIdentity(stateOf({}), { lookup: null, zones: new Set(['UTC']) });
    expect(result.config.timezone).toBeUndefined();
    expect(result.problems.join()).toContain('Asia/Tokyo');
  });

  it('excludes both configured domains and domains explicitly routed directly', () => {
    expect(plan(stateOf({})).excludedDomains).toEqual([
      'challenges.cloudflare.com',
      'bank.example',
      'exact.example',
    ]);
  });

  it('registers WebRTC API hiding alongside time zone and language overrides', () => {
    expect(
      plan(stateOf({ settings: { webrtc: { ...DEFAULT_SETTINGS.webrtc, hideApi: true } } })).config,
    ).toMatchObject({
      hideWebRtc: true,
    });
  });
});

describe('webRtcPolicyFor', () => {
  it('restricts WebRTC when proxied and releases control when direct or disabled', () => {
    expect(webRtcPolicyFor(stateOf({}))).toBe('disable_non_proxied_udp');
    expect(webRtcPolicyFor(stateOf({ settings: { mode: 'direct' } }))).toBeNull();
    expect(webRtcPolicyFor(stateOf({ settings: { enabled: false } }))).toBeNull();
    expect(webRtcPolicyFor(stateOf({ selected: 'DIRECT' }))).toBeNull();
  });

  it('honors the always and never policies', () => {
    const always = { ...DEFAULT_SETTINGS.webrtc, when: 'always' as const };
    expect(webRtcPolicyFor(stateOf({ settings: { mode: 'direct', webrtc: always } }))).toBe(
      'disable_non_proxied_udp',
    );
    const never = { ...DEFAULT_SETTINGS.webrtc, when: 'never' as const };
    expect(webRtcPolicyFor(stateOf({ settings: { webrtc: never } }))).toBeNull();
  });
});

describe('Node flags in status views', () => {
  it('identifies member and exit regions by name and skips unknown nodes, groups and built-in exits', () => {
    const state = stateOf({ selected: '美国 纽约' });
    const members = groupViews(state, {}).find((g) => g.name === 'PROXY')!.members;
    expect(members.map((m) => [m.name, m.region])).toEqual([
      [`${flag('JP')} 日本 01`, 'JP'],
      ['美国 纽约', 'US'],
      ['unknown-node', undefined],
      ['DIRECT', undefined],
    ]);
    const status = statusView(state, {}, [], 'chromium');
    expect(status.exit).toBe('美国 纽约');
    expect(status.exitRegion).toBe('US');
  });
});
