/** Profiles come from anywhere. A value of an unexpected type must cost its own entry, not the whole profile. */
import { stringify } from 'yaml';
import { expect, it } from 'vitest';
import {
  compileRouting,
  createRuntime,
  generatePac,
  parseSubscription,
  parseYaml,
  resolveConfig,
} from '../src/index.ts';

const PROFILE = `
mode: rule
proxies:
  - { name: A, type: http, server: a.test, port: 8080, username: u, password: p, tls: true, sni: x }
  - { name: B, type: socks5, server: b.test, port: 1080, dialer-proxy: A }
  - { name: C, type: ss, server: c.test, port: 1080, cipher: aes-128-gcm, password: x, plugin: obfs, plugin-opts: { mode: tls } }
proxy-providers:
  remote:
    type: http
    url: https://lists.test/proxies
    interval: 3600
    filter: a|b
    exclude-filter: c
    exclude-type: ss
    health-check: { enable: true, url: http://probe.test/, interval: 300 }
    override: { additional-prefix: x, proxy-name: [{ pattern: a, target: b }] }
  inline: { type: inline, payload: [{ name: I, type: http, server: i.test, port: 1 }] }
proxy-groups:
  - { name: PROXY, type: select, proxies: [AUTO, FB, LB, A, DIRECT], use: [remote, inline], filter: a, exclude-filter: z, exclude-type: ss }
  - { name: AUTO, type: url-test, proxies: [A, B, C], url: http://probe.test/, interval: 300, tolerance: 50, hidden: true, icon: x }
  - { name: FB, type: fallback, include-all: true, expected-status: 204 }
  - { name: LB, type: load-balance, proxies: [A, B], strategy: round-robin }
rule-providers:
  remote: { type: http, behavior: domain, url: https://lists.test/rules, format: yaml, interval: 86400 }
  inline: { type: inline, behavior: classical, payload: ['DOMAIN,a.test'] }
sub-rules: { sub: ['DOMAIN,c.test,PROXY', 'MATCH,DIRECT'] }
rules:
  - DOMAIN-SUFFIX,a.test,PROXY
  - DOMAIN-REGEX,^a.*$,A
  - AND,((DOMAIN,b.test),(NETWORK,TCP)),AUTO
  - RULE-SET,remote,LB
  - RULE-SET,inline,FB
  - SUB-RULE,(NETWORK,tcp),sub
  - GEOIP,CN,DIRECT,no-resolve
  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve
  - MATCH,PROXY
x-proxyhelper:
  primary-group: PROXY
  bypass: [localhost, '*.lan', 10.0.0.0/8]
  dns: { local-resolve: true }
  geodata: { base-url: https://geo.test/ }
  identity: { mode: auto, bindings: [{ match: A, country: JP, timezone: Asia/Tokyo, locales: [ja] }] }
`;

type Container = Record<string, unknown>;

function paths(value: unknown, path: string[] = []): string[][] {
  if (!value || typeof value !== 'object') return [path];
  const inner = Object.entries(value).flatMap(([key, item]) => paths(item, [...path, key]));
  return path.length ? [path, ...inner] : inner;
}

it('processes profiles with a wrong value in any place', { timeout: 60_000 }, () => {
  const profile = parseYaml(PROFILE).value as Container;
  const places = paths(profile);
  expect(places.length).toBeGreaterThan(100);
  const failures: string[] = [];
  for (const path of places) {
    for (const wrong of [null, 0, 2024, true, '', '((', [], [null], ['A', 5], {}, { name: null }]) {
      const damaged = structuredClone(profile);
      const parent = path.slice(0, -1).reduce((at, key) => at[key] as Container, damaged);
      parent[path.at(-1)!] = wrong;
      try {
        const { value } = parseSubscription(stringify(damaged));
        for (const platform of ['chromium', 'firefox'] as const) {
          const config = resolveConfig({ config: value.config ?? {}, platform }).value;
          const state = { selected: {}, health: {} };
          const { table } = compileRouting({ config, mode: 'rule', state, ruleSets: {} });
          generatePac(table);
          createRuntime().route(table, 'https://www.site.test/', 'www.site.test');
        }
      } catch (error) {
        failures.push(`${path.join('.')} = ${JSON.stringify(wrong)}: ${String(error)}`);
      }
    }
  }
  expect(failures).toEqual([]);
});
