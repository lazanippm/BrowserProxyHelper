/** Provider downloads run against an in-memory cache and the same routing table as the browser. */
import { describe, expect, it, vi } from 'vitest';
import {
  compileRouting,
  explainUrl,
  resolveConfig,
  type MihomoConfig,
  type Mode,
  type Overlay,
} from '@proxyhelper/core';
import type { FetchTextResult, PlatformPorts } from '../platform/ports.ts';
import type { Store } from '../storage/store.ts';
import { ProviderService } from './providers.ts';

const KEY = 'profile';
const PROXY = 'PROXY gateway.test:8888';
const BLOCK = 'PROXY 127.0.0.1:9';

const configOf = (lists: string[], origin = 'http://lists.test') =>
  ({
    proxies: [{ name: 'Exit', type: 'http', server: 'gateway.test', port: 8888 }],
    'proxy-groups': [{ name: 'PROXY', type: 'select', proxies: ['Exit'] }],
    'rule-providers': Object.fromEntries(
      lists.map((name) => [
        name,
        { type: 'http', behavior: 'domain', format: 'text', url: `${origin}/${name}` },
      ]),
    ),
    rules: [...lists.map((name) => `RULE-SET,${name},PROXY`), 'MATCH,DIRECT'],
  }) as MihomoConfig;

const response = (status: number, text = '+.example.com'): FetchTextResult => ({
  status,
  text,
  headers: {},
});

function setup(
  answer: (list: string, proxied: boolean) => number | FetchTextResult | Promise<FetchTextResult>,
) {
  const requests: string[] = [];
  const blobs = new Map<string, unknown>();
  let route: (url: string) => string;
  const ports = {
    now: () => 1_700_000_000_000,
    http: {
      fetchText: async (url: string) => {
        const list = new URL(url).pathname.slice(1);
        const proxied = route(url) === PROXY;
        requests.push(`${list} ${proxied ? 'proxied' : 'direct'}`);
        const result = await answer(list, proxied);
        if (result === 0) throw new TypeError('Failed to fetch');
        return typeof result === 'number' ? response(result) : result;
      },
    },
  } as unknown as PlatformPorts;
  const store = {
    getSettings: () => Promise.resolve({ subscriptionUserAgent: 'test' }),
    blobs: {
      get: (key: string) => Promise.resolve(blobs.get(key)),
      set: (key: string, value: unknown) => Promise.resolve(void blobs.set(key, value)),
    },
  } as unknown as Store;
  let rebuild: () => Promise<void>;
  const updated = vi.fn(() => void rebuild());
  const progress = vi.fn();
  const service = new ProviderService(ports, store, updated, progress);
  const build = async (
    config: MihomoConfig,
    options: {
      key?: string;
      force?: boolean;
      mode?: Mode;
      overlay?: Overlay;
      disabled?: boolean;
    } = {},
  ) => {
    const key = options.key ?? KEY;
    const providerProxies = await service.loadProxySets(key, config);
    const effective = resolveConfig({
      config,
      platform: 'chromium',
      overlay: options.overlay,
      providerProxies,
    }).value;
    const ruleSets = await service.loadRuleSets(key, effective);
    const compiled = compileRouting({
      config: effective,
      mode: options.mode ?? 'rule',
      state: { selected: {}, health: {} },
      ruleSets,
    });
    route = (url) => explainUrl(compiled.table, compiled.meta, url).pac;
    rebuild = () => build(config, { ...options, force: false });
    service.refresh(
      key,
      config,
      effective,
      !!options.force,
      options.disabled ? undefined : compiled,
    );
  };
  const settle = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve();
  };
  return {
    service,
    build,
    settle,
    updated,
    progress,
    requests,
    route: (url: string) => route(url),
  };
}

describe('Rule set downloads', () => {
  it('retries one HTTP download through the proxy without altering other traffic', async () => {
    const t = setup((_, proxied) => (proxied ? 200 : 0));
    const config = configOf(['a']);
    config.rules?.unshift('DOMAIN,mail.lists.test,REJECT', 'DOMAIN,portal.lists.test,DIRECT');
    await t.build(config);
    await t.settle();
    expect(t.requests).toEqual(['a direct', 'a proxied']);
    expect(t.service.failures).toEqual({});
    expect(t.route('http://example.com/')).toBe(PROXY);
    expect(t.route('http://lists.test/a')).toBe('DIRECT');
    expect(t.route('https://mail.lists.test/')).toBe(BLOCK);
    expect(t.route('http://portal.lists.test/')).toBe('DIRECT');
    expect(t.route('http://lists.test:8080/other')).toBe('DIRECT');
    expect(t.updated).toHaveBeenCalledTimes(1);
  });

  it('tries each way once on a network failure with no rebuild loop', async () => {
    const t = setup(() => 0);
    await t.build(configOf(['a']));
    await t.settle();
    expect(t.requests).toEqual(['a direct', 'a proxied']);
    expect(t.updated).not.toHaveBeenCalled();
    expect(t.service.failures).toEqual({ a: 'Failed to fetch' });
    await t.build(configOf(['a']), { force: true });
    await t.settle();
    expect(t.requests.slice(2)).toEqual(['a direct', 'a proxied']);
  });

  it.each([404, 410, 500])(
    'keeps routing intact after HTTP %i, including after removal',
    async (status) => {
      const t = setup(() => status);
      const config = configOf(['a']);
      config.rules?.unshift('DOMAIN,mail.lists.test,REJECT', 'DOMAIN,portal.lists.test,DIRECT');
      await t.build(config);
      await t.settle();
      expect(t.requests).toEqual(['a direct']);
      expect(t.updated).not.toHaveBeenCalled();
      expect(t.progress).toHaveBeenCalledTimes(2);
      expect(t.service.downloading).toEqual([]);
      expect(t.service.failures).toEqual({ a: `HTTP ${status}` });
      expect(t.route('https://mail.lists.test/')).toBe(BLOCK);
      expect(t.route('https://portal.lists.test/')).toBe('DIRECT');
      await t.build({ ...config, 'rule-providers': {} });
      await t.settle();
      expect(t.service.failures).toEqual({});
      expect(t.route('https://mail.lists.test/')).toBe(BLOCK);
    },
  );

  it.each([
    'DOMAIN,lists.test,DIRECT',
    'DOMAIN-SUFFIX,lists.test,REJECT',
    'MATCH,REJECT',
    'DST-PORT,80,DIRECT',
  ])('honors %s when a download fails', async (rule) => {
    const t = setup(() => 0);
    const config = configOf(['a']);
    config.rules?.unshift(rule);
    await t.build(config);
    await t.settle();
    expect(t.requests).toHaveLength(1);
    expect(t.route('http://lists.test/a')).toBe(rule.endsWith('REJECT') ? BLOCK : 'DIRECT');
  });

  it('never retries in Direct or Off, for site overrides, or when a URL may carry credentials', async () => {
    for (const options of [
      { mode: 'direct' as const },
      { disabled: true },
      { overlay: { siteRules: [{ domain: 'lists.test', action: 'direct' as const }] } },
    ]) {
      const t = setup(() => 0);
      await t.build(configOf(['a']), options);
      await t.settle();
      expect(t.requests).toHaveLength(1);
    }
    for (const url of [
      'https://lists.test',
      'http://test:example@lists.test',
      'http://lists.test/?key=test',
    ]) {
      const t = setup(() => 0);
      await t.build(configOf(['a'], url));
      await t.settle();
      expect(t.requests).toHaveLength(1);
    }
  });

  it('does not wait for a list with the same name from another profile', async () => {
    const t = setup((list) => (list === 'a' ? new Promise<FetchTextResult>(() => undefined) : 200));
    await t.build(configOf(['a']));
    await t.settle();
    expect(t.service.downloading).toEqual(['a']);
    const config = configOf(['a'], 'https://other.test/mirror');
    await t.build(config, { key: 'other' });
    await t.settle();
    expect(t.requests).toEqual(['a direct', 'mirror/a direct']);
    expect(t.service.downloading).toEqual(['a']);
    await t.build(configOf(['a']));
    await t.settle();
    expect(t.requests).toHaveLength(2);
  });

  it('replaces a list whose address changed and discards a late response from the old source', async () => {
    let finish!: (result: FetchTextResult) => void;
    const old = new Promise<FetchTextResult>((resolve) => {
      finish = resolve;
    });
    const t = setup((list) => (list === 'a' ? old : response(200, '+.new.test')));
    await t.build(configOf(['a']));
    await t.settle();
    const moved = configOf(['a'], 'https://lists.test/moved');
    await t.build(moved);
    await t.settle();
    expect(t.requests).toEqual(['a direct', 'moved/a direct']);
    finish(response(200, '+.old.test'));
    await t.settle();
    await t.build(moved);
    await t.settle();
    expect(t.requests).toHaveLength(2);
    expect(t.route('http://new.test/')).toBe(PROXY);
    expect(t.route('http://old.test/')).toBe('DIRECT');
  });

  it('never changes the route of sibling downloads when one file is missing', async () => {
    const t = setup((list, proxied) => (!proxied ? 0 : list === 'a' ? 200 : 404));
    await t.build(configOf(['a', 'typo']));
    await t.settle();
    expect(t.requests).toEqual([
      'a direct',
      'typo direct',
      'a proxied',
      'typo proxied',
      'typo direct',
      'typo proxied',
    ]);
    expect(t.route('http://lists.test/')).toBe('DIRECT');
    expect(t.service.failures).toEqual({ typo: 'HTTP 404' });
  });

  it('does not inherit a stale implicit list when changing profiles or geodata base', async () => {
    const geo = (path: string): MihomoConfig => ({
      ...configOf([]),
      rules: ['GEOSITE,sample,DIRECT', 'MATCH,REJECT'],
      'x-proxyhelper': { geodata: { 'base-url': `https://lists.test/${path}` } },
    });
    const t = setup((list) => (list.startsWith('one/') ? 200 : 404));
    await t.build(geo('one'));
    await t.settle();
    expect(t.route('https://example.com/')).toBe('DIRECT');
    for (const key of ['other', KEY]) {
      await t.build(geo('two'), { key });
      await t.settle();
      expect(t.route('https://example.com/')).toBe(BLOCK);
    }
  });

  it('separates downloads for different accounts at the same URL', async () => {
    let status = 200;
    const t = setup(() => status);
    const profile = (account: string) => {
      const config = configOf(['a']);
      config['rule-providers']!.a!.header = { Authorization: [account] };
      return config;
    };
    await t.build(profile('alpha'));
    await vi.waitFor(() => expect(t.updated).toHaveBeenCalledTimes(1));
    await t.build(profile('alpha'));
    expect(t.route('https://example.com/')).toBe(PROXY);
    status = 404;
    await t.build(profile('beta'));
    await vi.waitFor(() => expect(t.service.failures).toEqual({ a: 'HTTP 404' }));
    expect(t.route('https://example.com/')).toBe('DIRECT');
    expect(t.requests).toHaveLength(2);
  });

  it('keeps good rules for same-source invalid data only', async () => {
    let result = response(200);
    const t = setup(() => result);
    await t.build(configOf(['a']));
    await t.settle();
    for (const text of ['<html><body>Sign in</body></html>', 'Please sign in', '']) {
      result = response(200, text);
      await t.build(configOf(['a']), { force: true });
      await t.settle();
      expect(t.service.failures).toHaveProperty('a');
      expect(t.route('https://example.com/')).toBe(PROXY);
    }
    result = response(404);
    await t.build(configOf(['a'], 'http://other.test'));
    await t.settle();
    expect(t.route('https://example.com/')).toBe('DIRECT');
  });

  it('reuses a proxy list only for the same source and rejects empty replacements', async () => {
    const profile = (url: string): MihomoConfig => ({
      'proxy-providers': { nodes: { type: 'http', url } },
      'proxy-groups': [{ name: 'Group', type: 'select', use: ['nodes'] }],
      rules: ['MATCH,Group'],
    });
    const good = profile('https://lists.test/nodes');
    let result = response(
      200,
      'proxies: [{name: Exit, type: http, server: gateway.test, port: 8888}]',
    );
    const t = setup(() => result);
    await t.build(good);
    await t.settle();
    expect(t.route('http://example.com/')).toBe(PROXY);
    for (const text of [
      'proxies: expired',
      'rules: ["MATCH,DIRECT"]',
      'proxies: []',
      'proxies: [{name: Exit, type: http}]',
    ]) {
      result = response(200, text);
      await t.build(good, { force: true });
      await t.settle();
      expect(t.service.failures).toHaveProperty('nodes');
      expect(t.route('http://example.com/')).toBe(PROXY);
    }
    result = response(404);
    await t.build(profile('https://lists.test/new'));
    await t.settle();
    expect(t.route('http://example.com/')).not.toBe(PROXY);
  });
});
