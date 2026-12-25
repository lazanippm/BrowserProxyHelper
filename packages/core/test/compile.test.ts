import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildIpv4Segments,
  compileRouting,
  createRuntime,
  explainUrl,
  generatePac,
  parseClashConfig,
  resolveConfig,
  type CompileState,
  type MihomoConfig,
  type Mode,
  type RuleSetContent,
} from '../src/index.ts';

const runtime = createRuntime();

interface BuildOptions {
  mode?: Mode;
  state?: Partial<CompileState>;
  ruleSets?: Record<string, RuleSetContent>;
  platform?: 'chromium' | 'firefox';
}

function build(config: MihomoConfig, options: BuildOptions = {}) {
  const effective = resolveConfig({ config, platform: options.platform ?? 'chromium' }).value;
  const result = compileRouting({
    config: effective,
    mode: options.mode ?? 'rule',
    state: { selected: {}, health: {}, ...options.state },
    ruleSets: options.ruleSets ?? {},
  });
  const route = (url: string) => {
    const host = /^[a-z]+:\/\/(\[[^\]]+\]|[^:/?#]+)/i.exec(url)?.[1] ?? '';
    return runtime.route(result.table, url, host);
  };
  return { ...result, effective, route };
}

const A = 'HTTPS a.example.com:443';
const B = 'PROXY b.example.com:8080';
const S = 'SOCKS5 s.example.com:1080';
const BLACKHOLE = 'PROXY 127.0.0.1:9';

const base = (rules: string[], groups?: MihomoConfig['proxy-groups']): MihomoConfig => ({
  proxies: [
    { name: 'A', type: 'http', server: 'a.example.com', port: 443, tls: true },
    { name: 'B', type: 'http', server: 'b.example.com', port: 8080 },
    { name: 'S', type: 'socks5', server: 's.example.com', port: 1080 },
    { name: 'V', type: 'vmess', server: 'v.example.com', port: 443, uuid: 'x' },
  ],
  'proxy-groups': groups ?? [{ name: 'P', type: 'select', proxies: ['A', 'B', 'S', 'DIRECT'] }],
  rules,
});

describe('Rule semantics', () => {
  it('DOMAIN / SUFFIX / KEYWORD / WILDCARD / REGEX', () => {
    const { route } = build(
      base([
        'DOMAIN,exact.com,B',
        'DOMAIN-SUFFIX,suffix.com,S',
        'DOMAIN-KEYWORD,kw,A',
        'DOMAIN-WILDCARD,*.wild?.com,B',
        'DOMAIN-REGEX,(?i)^re[0-9]+\\.com$,S',
        'MATCH,DIRECT',
      ]),
    );
    expect(route('http://exact.com/')).toBe(B);
    expect(route('http://www.exact.com/')).toBe('DIRECT');
    expect(route('https://suffix.com/')).toBe(S);
    expect(route('https://a.b.suffix.com/')).toBe(S);
    expect(route('https://notsuffix.com/')).toBe('DIRECT');
    expect(route('https://xkwx.org/')).toBe(A);
    expect(route('https://a.wild1.com/')).toBe(B);
    expect(route('https://re42.com/')).toBe(S);
  });

  it('chooses the first match even if later rules also match', () => {
    const { route } = build(
      base(['DOMAIN-KEYWORD,goo,B', 'DOMAIN-SUFFIX,google.com,A', 'MATCH,S']),
    );
    expect(route('https://www.google.com/')).toBe(B);
    const swapped = build(base(['DOMAIN-SUFFIX,google.com,A', 'DOMAIN-KEYWORD,goo,B', 'MATCH,S']));
    expect(swapped.route('https://www.google.com/')).toBe(A);
    expect(swapped.route('https://goo.gl/')).toBe(B);
    expect(swapped.route('https://other.com/')).toBe(S);
  });

  it('matches IP literals without resolving hostnames locally by default (ADR-008)', () => {
    const { route } = build(base(['IP-CIDR,10.0.0.0/8,B', 'IP-CIDR6,2001:db8::/32,S', 'MATCH,A']));
    expect(route('http://10.1.2.3/')).toBe('DIRECT'); // The default bypass list covers private addresses.
    const noBypass = build({
      ...base(['IP-CIDR,1.2.0.0/16,B', 'IP-CIDR6,2001:db8::/32,S', 'MATCH,A']),
    });
    expect(noBypass.route('http://1.2.3.4/')).toBe(B);
    expect(noBypass.route('http://[2001:db8::1]/')).toBe(S);
    expect(noBypass.route('http://example.com/')).toBe(A);
  });

  it('evaluates DST-PORT, NETWORK and logical rules', () => {
    const { route } = build(
      base([
        'AND,((DOMAIN-SUFFIX,a.com),(DST-PORT,8443)),B',
        'OR,((DOMAIN,x.com),(DOMAIN,y.com)),S',
        'NOT,((DOMAIN-SUFFIX,cn)),A',
        'MATCH,DIRECT',
      ]),
    );
    expect(route('https://www.a.com:8443/')).toBe(B);
    expect(route('https://www.a.com/')).toBe(A); // Port 443 fails the AND condition and falls through to NOT.
    expect(route('http://y.com/')).toBe(S);
    expect(route('http://baidu.cn/')).toBe('DIRECT');
    const net = build(base(['NETWORK,udp,B', 'NETWORK,tcp,S', 'MATCH,A']));
    expect(net.route('https://z.com/')).toBe(S);
  });

  it('matches domain, ipcidr and classical rule sets as well as GEOSITE and GEOIP', () => {
    const config: MihomoConfig = {
      ...base([
        'RULE-SET,dom,B',
        'RULE-SET,ips,S',
        'RULE-SET,cls,A',
        'GEOSITE,cn,DIRECT',
        'GEOIP,CN,B',
        'MATCH,A',
      ]),
      'rule-providers': {
        dom: { type: 'http', behavior: 'domain', url: 'https://x/dom.list' },
        ips: { type: 'http', behavior: 'ipcidr', url: 'https://x/ip.list' },
        cls: {
          type: 'inline',
          behavior: 'classical',
          payload: ['DOMAIN-KEYWORD,cls', 'DST-PORT,9999'],
        },
      },
    };
    const { route, meta } = build(config, {
      ruleSets: {
        dom: { behavior: 'domain', entries: ['+.plus.com', '.sub.com', '*.one.com', 'exact.com'] },
        ips: { behavior: 'ipcidr', entries: ['8.8.8.0/24'] },
        'geosite:cn': { behavior: 'domain', entries: ['+.baidu.com'] },
        'geoip:cn': { behavior: 'ipcidr', entries: ['114.114.114.0/24'] },
      },
    });
    expect(route('https://plus.com/')).toBe(B);
    expect(route('https://a.plus.com/')).toBe(B);
    expect(route('https://sub.com/')).toBe(A); // .sub.com excludes the parent domain.
    expect(route('https://x.sub.com/')).toBe(B);
    expect(route('https://x.one.com/')).toBe(B);
    expect(route('https://y.x.one.com/')).toBe(A);
    expect(route('http://8.8.8.8/')).toBe(S);
    expect(route('https://mycls.org/')).toBe(A);
    expect(route('https://www.baidu.com/')).toBe('DIRECT');
    expect(route('http://114.114.114.114/')).toBe(B);
    expect(meta.missingRuleSets).toEqual([]);
  });

  it('reports missing rule sets and skips their rules until download', () => {
    const { route, meta } = build(base(['GEOSITE,cn,DIRECT', 'MATCH,A']));
    expect(meta.missingRuleSets).toEqual(['geosite:cn']);
    expect(route('https://www.baidu.com/')).toBe(A);
  });

  it('skips unsupported rules and PASS, and sends REJECT to the blackhole proxy', () => {
    const { route, meta } = build(
      base(['PROCESS-NAME,chrome.exe,B', 'DOMAIN,p.com,PASS', 'DOMAIN,ad.com,REJECT', 'MATCH,S']),
    );
    expect(route('http://p.com/')).toBe(S);
    expect(route('http://ad.com/')).toBe(BLACKHOLE);
    expect(meta.rules[0]?.skip).toContain('PROCESS-NAME');
  });
});

describe('Proxy groups', () => {
  it('uses the selection or the first usable proxy if the selection is unavailable', () => {
    expect(
      build(base(['MATCH,P']), { state: { selected: { P: 'S' } } }).route('https://x.com/'),
    ).toBe(S);
    expect(
      build(base(['MATCH,P']), { state: { selected: { P: 'V' } } }).route('https://x.com/'),
    ).toBe(A);
  });

  it('orders url-test failover by latency and keeps the current proxy within tolerance', () => {
    const groups = [{ name: 'U', type: 'url-test', proxies: ['A', 'B', 'S'], tolerance: 50 }];
    const health = {
      A: { delay: 300, alive: true, testedAt: 1 },
      B: { delay: 100, alive: true, testedAt: 1 },
      S: { delay: null, alive: false, testedAt: 1 },
    };
    expect(build(base(['MATCH,U'], groups), { state: { health } }).route('https://x.com/')).toBe(
      `${B}; ${A}; ${S}`,
    );
    const kept = build(base(['MATCH,U'], groups), {
      state: {
        health: { ...health, A: { delay: 140, alive: true, testedAt: 1 } },
        selected: { U: 'A' },
      },
    });
    expect(kept.route('https://x.com/')).toBe(`${A}; ${B}; ${S}`);
  });

  it('puts healthy fallback members first in configured order', () => {
    const groups = [{ name: 'F', type: 'fallback', proxies: ['A', 'B', 'S'] }];
    const health = {
      A: { delay: null, alive: false, testedAt: 1 },
      B: { delay: 500, alive: true, testedAt: 1 },
    };
    expect(build(base(['MATCH,F'], groups), { state: { health } }).route('https://x.com/')).toBe(
      `${B}; ${S}; ${A}`,
    );
  });

  it('keeps a site on one proxy and distributes different sites across proxies', () => {
    const groups = [{ name: 'L', type: 'load-balance', proxies: ['A', 'B', 'S'] }];
    const { route } = build(base(['MATCH,L'], groups));
    expect(route('https://a.site1.com/')).toBe(route('https://b.site1.com/'));
    const outputs = new Set(Array.from({ length: 30 }, (_, i) => route(`https://site${i}.com/`)));
    expect(outputs.size).toBeGreaterThan(1);
  });

  it('blocks groups without usable browser proxies by default and allows opting into direct connections (ADR-007)', () => {
    const groups = [{ name: 'X', type: 'select', proxies: ['V'] }];
    const blocked = build(base(['MATCH,X'], groups));
    expect(blocked.route('https://x.com/')).toBe(BLACKHOLE);
    expect(blocked.diagnostics.some((d) => d.code === 'group.no-usable-member')).toBe(true);
    const direct = build({
      ...base(['MATCH,X'], groups),
      'x-proxyhelper': { 'empty-group': 'direct' },
    });
    expect(direct.route('https://x.com/')).toBe('DIRECT');
  });

  it('routes global mode through GLOBAL and direct mode through DIRECT', () => {
    const config = base(['MATCH,DIRECT']);
    expect(
      build(config, { mode: 'global', state: { selected: { GLOBAL: 'B' } } }).route(
        'https://x.com/',
      ),
    ).toBe(B);
    expect(build(config, { mode: 'direct' }).route('https://x.com/')).toBe('DIRECT');
  });
});

describe('Bypass and latency probes', () => {
  it('bypasses localhost, single-label hosts and private addresses by default and accepts extra entries', () => {
    const { route } = build({
      ...base(['MATCH,A']),
      'x-proxyhelper': { bypass: ['*.corp.example', '100.64.1.0/24'] },
    });
    expect(route('http://localhost:3000/')).toBe('DIRECT');
    expect(route('http://intranet/')).toBe('DIRECT');
    expect(route('http://192.168.1.1/')).toBe('DIRECT');
    expect(route('http://printer.local/')).toBe('DIRECT');
    expect(route('http://git.corp.example/')).toBe('DIRECT');
    expect(route('http://www.google.com/')).toBe(A);
  });

  it('routes probes to the requested proxy by token without affecting regular traffic', () => {
    const { route, meta } = build(base(['MATCH,DIRECT']));
    const token = meta.probeTokens.S!;
    expect(route(`http://www.gstatic.com/generate_204?__ph_probe=${token}&_=1`)).toBe(S);
    expect(route('http://www.gstatic.com/generate_204')).toBe('DIRECT');
    expect(meta.probeTokens.V).toBeUndefined();
  });
});

describe('Route explanations', () => {
  it('reports the rule, selection path and PAC result', () => {
    const { table, meta } = build(
      base(
        ['DOMAIN-SUFFIX,google.com,P', 'MATCH,DIRECT'],
        [
          { name: 'P', type: 'select', proxies: ['U'] },
          { name: 'U', type: 'url-test', proxies: ['B', 'A'] },
        ],
      ),
    );
    const result = explainUrl(table, meta, 'https://mail.google.com/x');
    expect(result).toMatchObject({
      kind: 'rule',
      ruleIndex: 0,
      rule: 'DOMAIN-SUFFIX,google.com,P',
      target: 'P',
      via: ['P', 'U', 'B'],
    });
    expect(explainUrl(table, meta, 'https://other.org/')).toMatchObject({
      kind: 'rule',
      ruleIndex: 1,
      target: 'DIRECT',
    });
    expect(explainUrl(table, meta, 'http://localhost/').kind).toBe('bypass');
    const noMatch = build(base(['DOMAIN,only.com,A']));
    expect(explainUrl(noMatch.table, noMatch.meta, 'https://other.org/')).toMatchObject({
      kind: 'no-match',
      pac: 'DIRECT',
    });
  });
});

describe('Range tables', () => {
  it('resolves overlapping ranges using the lowest rule number', () => {
    const segments = buildIpv4Segments([
      { start: 0, end: 100, rule: 5 },
      { start: 50, end: 60, rule: 2 },
      { start: 90, end: 200, rule: 7 },
    ]);
    expect(segments).toEqual({
      start: [0, 50, 61, 101],
      end: [49, 60, 100, 200],
      rule: [5, 2, 5, 7],
    });
  });
});

describe('PAC and runtime differential tests', () => {
  const airport = parseClashConfig(
    readFileSync(new URL('./fixtures/airport.yaml', import.meta.url), 'utf8'),
  ).value!;
  const config: MihomoConfig = {
    ...airport,
    rules: [
      'DOMAIN-REGEX,^api[0-9]+\\.example\\.org$,🚀 节点选择',
      'AND,((DOMAIN-KEYWORD,shop),(DST-PORT,443/8443)),♻️ 自动选择',
      'IP-CIDR,203.0.113.0/24,🔯 故障转移,no-resolve',
      'IP-CIDR6,2001:db8:1::/48,🚀 节点选择',
      ...(airport.rules ?? []),
    ],
  };
  const ruleSets: Record<string, RuleSetContent> = {
    ads: { behavior: 'domain', entries: ['+.ads.com', '.tracker.net', '*.pixel.io'] },
    'geosite:cn': { behavior: 'domain', entries: ['+.baidu.com', '+.qq.com', 'cn'] },
    'geoip:cn': { behavior: 'ipcidr', entries: ['1.0.1.0/24', '114.114.0.0/16', '2400:da00::/32'] },
  };
  const health = { '🇭🇰 香港 02': { delay: 80, alive: true, testedAt: 1 } };
  const modes: Mode[] = ['rule', 'global', 'direct'];

  const label = fc.stringMatching(/^[a-z0-9]([a-z0-9-]{0,8}[a-z0-9])?$/);
  const known = fc.constantFrom(
    'baidu.com',
    'qq.com',
    'ads.com',
    'tracker.net',
    'pixel.io',
    'openai.com',
    'google.com',
    'netflix.com',
    'youtube.com',
    'example.org',
    'shop.com',
    'cn',
    'local',
  );
  const domain = fc.oneof(
    fc
      .tuple(fc.array(label, { maxLength: 3 }), known)
      .map(([labels, k]) => [...labels, k].join('.')),
    fc
      .tuple(
        fc.array(label, { minLength: 1, maxLength: 4 }),
        fc.constantFrom('com', 'org', 'net', 'io'),
      )
      .map(([l, t]) => [...l, t].join('.')),
    fc.integer({ min: 0, max: 99 }).map((n) => `api${n}.example.org`),
    label,
  );
  const ipv4 = fc
    .tuple(
      fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
    )
    .map((p) => p.join('.'));
  const ipv6 = fc
    .constantFrom('2001:db8:1::5', '2001:db8:2::5', '2400:da00::1', '::1', 'fe80::1')
    .map((h) => `[${h}]`);
  const host = fc.oneof(
    { weight: 6, arbitrary: domain },
    { weight: 2, arbitrary: ipv4 },
    { weight: 1, arbitrary: ipv6 },
  );
  const url = fc
    .tuple(
      fc.constantFrom('http', 'https', 'ws', 'wss'),
      host,
      fc.option(fc.constantFrom(443, 8443, 80, 8080, 9999), { nil: undefined }),
    )
    .map(([scheme, h, port]) => ({
      url: `${scheme}://${h}${port ? `:${port}` : ''}/path?q=1`,
      host: h,
    }));

  for (const mode of modes) {
    it(`matches 10,000 random URLs in ${mode} mode`, () => {
      const { table } = build(config, {
        mode,
        ruleSets,
        state: { health, selected: { GLOBAL: '🇯🇵 日本 01' } },
      });
      const pac = generatePac(table);
      const sandbox = vm.createContext({});
      vm.runInContext(pac, sandbox);
      const find = sandbox.FindProxyForURL as (u: string, h: string) => string;
      fc.assert(
        fc.property(url, ({ url: u, host: h }) => {
          expect(find(u, h)).toBe(runtime.route(table, u, h));
        }),
        { numRuns: 10_000 },
      );
    });
  }

  it('generates ASCII-only PAC for Chromium while retaining non-ASCII rules', () => {
    const { table } = build(
      base(
        ['DOMAIN,中文.example,B', 'DOMAIN-REGEX,^测试\\d+\\.com$,S', 'MATCH,A'],
        [{ name: '🚀 节点选择', type: 'select', proxies: ['A'] }],
      ),
    );
    const pac = generatePac(table);
    expect([...pac].every((c) => c.charCodeAt(0) < 128)).toBe(true);
    const sandbox = vm.createContext({});
    vm.runInContext(pac, sandbox);
    const find = sandbox.FindProxyForURL as (u: string, h: string) => string;
    expect(find('http://中文.example/', '中文.example')).toBe(B);
    expect(find('http://测试1.com/', '测试1.com')).toBe(S);
  });

  it('escapes configuration strings as JSON so PAC cannot execute their contents', () => {
    const evil = build({
      proxies: [{ name: '"; alert(1); //', type: 'http', server: 'a.com', port: 80 }],
      'proxy-groups': [{ name: 'G', type: 'select', proxies: ['"; alert(1); //'] }],
      rules: ['DOMAIN,x");alert(1);(",G', 'MATCH,DIRECT'],
    });
    const pac = generatePac(evil.table);
    const sandbox = vm.createContext({
      alert: () => {
        throw new Error('Unexpected execution');
      },
    });
    vm.runInContext(pac, sandbox);
    expect((sandbox.FindProxyForURL as (u: string, h: string) => string)('http://x/', 'x')).toBe(
      'DIRECT',
    );
  });
});
