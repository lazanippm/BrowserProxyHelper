import { afterEach, describe, expect, it } from 'vitest';
import type { StatusView } from '../messaging/contract.ts';
import { setLanguage } from './i18n.ts';
import { otherExitText, routeExit, routeReason, ruleMatch, type RouteLike } from './route.ts';

const route = (patch: Partial<RouteLike>): RouteLike => ({
  kind: 'rule',
  rule: null,
  via: [],
  pac: 'DIRECT',
  ...patch,
});

afterEach(() => setLanguage('en'));

describe('ruleMatch', () => {
  it('describes common rules and keeps other rules as written', () => {
    expect(ruleMatch('DOMAIN-SUFFIX,example.com,PROXY')).toBe('example.com and its subdomains');
    expect(ruleMatch('MATCH,DIRECT')).toBe('all other sites');
    expect(ruleMatch('IP-CIDR6,2001:db8::/32,PROXY,no-resolve')).toBe('IP range 2001:db8::/32');
    expect(ruleMatch('DST-PORT,443,PROXY')).toBe('DST-PORT,443,PROXY');
    expect(ruleMatch('broken')).toBe('broken');
  });
});

describe('routeReason', () => {
  it('distinguishes site, custom and profile rules', () => {
    const rule = 'DOMAIN,a.example,PROXY';
    const reasons = (['site', 'overlay', 'config'] as const).map((origin) =>
      routeReason(route({ rule, origin })),
    );
    expect(new Set(reasons).size).toBe(3);
    for (const reason of reasons) expect(reason).toContain('a.example');
  });
});

describe('routeExit', () => {
  it('names the proxy and says when a connection is direct or blocked', () => {
    expect(routeExit(route({ via: ['PROXY', 'Desk'], pac: 'PROXY desk:1' }))).toContain(
      'PROXY → Desk',
    );
    expect(routeExit(route({ kind: 'bypass' }))).toBe('Connects directly');
    expect(routeExit(route({ via: ['DIRECT'] }))).toBe('Connects directly');
    expect(routeExit(route({ via: ['PROXY', 'DIRECT'] }))).toBe(
      'Connects directly (PROXY → DIRECT)',
    );
    expect(routeExit(route({ via: ['REJECT-DROP'], pac: 'PROXY 127.0.0.1:9' }))).toBe('Blocked');
  });

  it('claims no route for requests that ProxyHelper did not handle', () => {
    const unrouted = route({ kind: 'unrouted', pac: '' });
    expect(routeExit(unrouted)).toBe('Not routed by ProxyHelper');
    expect(routeReason(unrouted)).toContain('off');
  });

  it('names the exit that the browser used instead', () => {
    expect(otherExitText('Spare')).toContain('used Spare instead');
    expect(otherExitText('DIRECT')).toContain('directly instead');
  });

  it('uses the localized label of a generated group', () => {
    const status = { groups: [{ name: '自动选择', label: 'Auto-select' }] } as StatusView;
    const auto = route({ via: ['PROXY', '自动选择', 'Desk'], pac: 'PROXY desk:1' });
    expect(routeExit(auto, status)).toContain('PROXY → Auto-select → Desk');
  });

  it('follows the interface language', () => {
    setLanguage('zh-CN');
    expect(routeExit(route({ via: ['DIRECT'] }))).toBe('直连');
  });
});
