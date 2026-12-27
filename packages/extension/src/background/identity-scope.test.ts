import { compileRouting, parseSubscription, resolveConfig } from '@proxyhelper/core';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../storage/schema.ts';
import type { EngineState } from './engine.ts';
import { identityScope, seesIdentity } from './identity-scope.ts';

interface Options {
  settings?: Partial<Settings>;
  exclude?: string[];
  selected?: Record<string, string>;
  bypass?: string[];
}

function scopeOf(rules: string[], { settings, exclude = [], selected = {}, bypass }: Options = {}) {
  const config = parseSubscription(`
proxies:
  - { name: node, type: http, server: 1.1.1.1, port: 8080 }
proxy-groups:
  - { name: PROXY, type: select, proxies: [node] }
  - { name: Domestic, type: select, proxies: [DIRECT, node] }
rules: ${JSON.stringify([...rules, 'MATCH,PROXY'])}
x-proxyhelper: ${JSON.stringify(bypass ? { bypass } : {})}
`).value.config!;
  const effective = resolveConfig({ config, platform: 'chromium' }).value;
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...settings,
    identity: { ...DEFAULT_SETTINGS.identity, exclude },
  };
  const compiled = compileRouting({
    config: effective,
    mode: merged.mode,
    state: { selected, health: {} },
    ruleSets: {},
  });
  const { excluded, exactExcluded, ...rest } = identityScope({
    settings: merged,
    compiled,
  } as EngineState);
  // Local names are always on the bypass list.
  return {
    ...rest,
    excluded: excluded.filter((host) => host !== 'local'),
    exactExcluded: exactExcluded.filter((host) => host !== 'localhost'),
  };
}

describe('identityScope', () => {
  const direct = ['DOMAIN-SUFFIX,bank.example,DIRECT', 'DOMAIN,exact.example,DIRECT'];

  it('covers domains that connect directly, including through a group', () => {
    const rules = [...direct, 'DOMAIN-SUFFIX,home.example,Domestic'];
    expect(scopeOf(rules)).toMatchObject({
      excluded: ['bank.example', 'home.example'],
      exactExcluded: ['exact.example'],
    });
    expect(scopeOf(rules, { selected: { Domestic: 'node' } }).excluded).toEqual(['bank.example']);
  });

  it('covers single addresses', () => {
    const rules = ['IP-CIDR,198.51.100.7/32,DIRECT,no-resolve', 'IP-CIDR,203.0.113.0/24,DIRECT'];
    const scope = scopeOf(rules);
    expect(scope.exactExcluded).toEqual(['198.51.100.7']);
    expect(seesIdentity(scope, '198.51.100.7')).toBe(false);
    expect(seesIdentity(scope, '198.51.100.8')).toBe(true);
  });

  it('does not expand a direct DOMAIN or exact bypass to proxied children', () => {
    const rules = ['DOMAIN,bank.example,Domestic'];
    const scope = scopeOf(rules, { bypass: ['intranet.example'] });
    for (const host of ['bank.example', 'intranet.example']) {
      expect(seesIdentity(scope, host)).toBe(false);
      expect(seesIdentity(scope, 'www.' + host)).toBe(true);
    }
    expect(seesIdentity(scopeOf(rules, { selected: { Domestic: 'node' } }), 'bank.example')).toBe(
      true,
    );
    expect(seesIdentity(scopeOf(rules, { settings: { mode: 'global' } }), 'bank.example')).toBe(
      true,
    );
  });

  it('resolves exact exceptions in both directions without affecting descendants', () => {
    const scope = scopeOf([
      'DOMAIN,bank.example,DIRECT',
      'DOMAIN-SUFFIX,bank.example,PROXY',
      'DOMAIN,cdn.example,PROXY',
      'DOMAIN,shop.cdn.example,PROXY',
      'DOMAIN-SUFFIX,cdn.example,DIRECT',
    ]);
    expect(seesIdentity(scope, 'bank.example')).toBe(false);
    expect(seesIdentity(scope, 'www.bank.example')).toBe(true);
    expect(seesIdentity(scope, 'cdn.example')).toBe(true);
    expect(seesIdentity(scope, 'www.cdn.example')).toBe(false);
    expect(seesIdentity(scope, 'shop.cdn.example')).toBe(true);
    expect(seesIdentity(scope, 'www.shop.cdn.example')).toBe(false);
    const personal = scopeOf(['DOMAIN,site.example,PROXY'], { exclude: ['example'] });
    expect(seesIdentity(personal, 'site.example')).toBe(false);
  });

  it('does not use a specifically named child to decide the route for its siblings', () => {
    const scope = scopeOf(['DOMAIN,subdomain.area.test,DIRECT', 'DOMAIN-SUFFIX,area.test,PROXY']);
    expect(seesIdentity(scope, 'subdomain.area.test')).toBe(false);
    expect(seesIdentity(scope, 'sibling.area.test')).toBe(true);
  });

  it('ignores the rules when the mode does', () => {
    const options = { exclude: ['mine.example'], bypass: ['*.lan.example'] };
    expect(scopeOf(direct, { ...options, settings: { mode: 'global' } }).excluded).toEqual([
      'mine.example',
      'lan.example',
    ]);
    for (const settings of [{ mode: 'direct' as const }, { enabled: false }]) {
      expect(scopeOf(direct, { ...options, settings }).excluded).toEqual(['mine.example']);
    }
  });

  it('never excludes a domain that an earlier rule sends through the proxy', () => {
    expect(scopeOf(['DOMAIN-SUFFIX,bank.example,PROXY', ...direct]).excluded).toEqual([]);
    // Only the domain itself connects directly here. Its subdomains use the proxy.
    expect(
      scopeOf(['DOMAIN,bank.example,DIRECT', 'DOMAIN-SUFFIX,bank.example,PROXY']).excluded,
    ).toEqual([]);
    expect(scopeOf(['DOMAIN-KEYWORD,bank,PROXY', ...direct]).excluded).toEqual([]);
  });

  it('keeps the identity on proxied domains below a direct one', () => {
    const rules = [
      'DOMAIN-SUFFIX,cdn.shop.example,DIRECT',
      'DOMAIN-SUFFIX,shop.example,PROXY',
      'DOMAIN-SUFFIX,ads.example,REJECT',
      'DOMAIN-SUFFIX,plain.example,DIRECT',
      'DOMAIN-SUFFIX,example,DIRECT',
      'DOMAIN-SUFFIX,other.test,PROXY',
    ];
    expect(scopeOf(rules)).toMatchObject({
      excluded: ['example'],
      kept: ['shop.example'],
      omitted: 0,
    });
    // Sites the user lists win over both.
    expect(scopeOf(rules, { exclude: ['pay.shop.example'] })).toMatchObject({
      excluded: ['pay.shop.example', 'example'],
      kept: ['shop.example'],
    });
    expect(scopeOf(rules, { exclude: ['shop.example'] }).kept).toEqual([]);
  });

  it('decides by the closest listed domain', () => {
    const scope = {
      excluded: ['example', 'pay.shop.example'],
      kept: ['shop.example'],
      exactExcluded: [],
      exactKept: [],
    };
    const covered = (host: string) => seesIdentity(scope, host);
    expect(
      ['example', 'www.example', 'pay.shop.example', 'a.pay.shop.example'].map(covered),
    ).toEqual([false, false, false, false]);
    expect(
      ['shop.example', 'www.shop.example', 'other.test', 'myexample', ''].map(covered),
    ).toEqual([true, true, true, true, true]);
  });

  it('drops names that would invalidate the script registration', () => {
    const names = ['https://broken.example/path', '999.1.1.1', 'name.1', 'two words'];
    const rules = names.map((name) => `DOMAIN-SUFFIX,${name},DIRECT`);
    expect(scopeOf([...rules, ...direct])).toMatchObject({
      excluded: ['bank.example'],
      exactExcluded: ['exact.example'],
    });
  });

  it('keeps every excluded site and counts the direct domains above the limit', () => {
    const rules = Array.from({ length: 2100 }, (_, i) => `DOMAIN-SUFFIX,site${i}.example,DIRECT`);
    const scope = scopeOf(rules, { exclude: ['mine.example'] });
    expect(scope.excluded[0]).toBe('mine.example');
    // The two local names count as well.
    expect(scope.excluded).toHaveLength(1998);
    expect(scope.omitted).toBe(103);
  });
});
