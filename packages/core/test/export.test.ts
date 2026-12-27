import { describe, expect, it } from 'vitest';
import {
  buildPresetConfig,
  exportConfigYaml,
  parseClashConfig,
  PRIMARY_GROUP,
  REDACTED,
  resolveConfig,
  type MihomoConfig,
} from '../src/index.ts';

/** Every fictional secret contains this marker, so one assertion covers all of them. */
const MARK = 'hush';

const redacted = (config: MihomoConfig) => exportConfigYaml(config, { redact: true });
const reparse = (text: string) => parseClashConfig(text).value!;

describe('Site rules in an export', () => {
  it('use IP rules for addresses, which mihomo leaves out of domain rules', () => {
    const siteRules = [
      { domain: 'site.example', action: 'proxy' as const },
      { domain: '198.51.100.7', action: 'direct' as const },
      { domain: '2001:db8::1', action: 'reject' as const },
    ];
    const config: MihomoConfig = { rules: ['MATCH,DIRECT'] };
    const text = exportConfigYaml(config, { overlay: { siteRules }, primaryGroup: 'Main' });
    expect(reparse(text).rules).toEqual([
      'DOMAIN-SUFFIX,site.example,Main',
      'IP-CIDR,198.51.100.7/32,DIRECT,no-resolve',
      'IP-CIDR6,2001:db8::1/128,REJECT,no-resolve',
      'MATCH,DIRECT',
    ]);
  });
});

describe('Redacted export', () => {
  it('hides credentials, paths and tokens in both provider types', () => {
    const text = redacted({
      'proxy-providers': {
        sub: { type: 'http', url: `https://${MARK}-user:${MARK}-pass@sub.example.com/${MARK}?t=1` },
      },
      'rule-providers': {
        ads: {
          type: 'http',
          behavior: 'domain',
          url: `https://${MARK}:${MARK}@rules.example.com/${MARK}/ads.yaml?token=${MARK}#${MARK}`,
        },
      },
    });
    expect(text).not.toContain(MARK);
    const config = reparse(text);
    expect(config['proxy-providers']?.sub?.url).toBe(`https://sub.example.com/${REDACTED}`);
    expect(config['rule-providers']?.ads?.url).toBe(`https://rules.example.com/${REDACTED}`);
  });

  it('masks whole provider URLs even when a quote would split an embedded link', () => {
    const config: MihomoConfig = {
      'proxy-providers': {
        sub: {
          type: 'http',
          url: `https://${MARK}:pa'ss@proxy.example.org/list?token=${MARK}`,
          'health-check': { url: `https://proxy.example.org/my plan?token=${MARK}` },
        },
      },
      'rule-providers': {
        ads: {
          type: 'http',
          behavior: 'domain',
          url: `https://rules.example.org/o'connor/?token=${MARK}`,
        },
      },
    };
    const text = redacted(config);
    expect(text).not.toContain(MARK);
    expect(text).not.toContain("pa'ss");
    const masked = reparse(text);
    expect(masked['proxy-providers']?.sub?.url).toBe(`https://proxy.example.org/${REDACTED}`);
    expect(masked['rule-providers']?.ads?.url).toBe(`https://rules.example.org/${REDACTED}`);
    expect(reparse(exportConfigYaml(config))).toEqual(config);
  });

  it('masks tokens in relative transport paths, including arrays and inline providers', () => {
    const config: MihomoConfig = {
      proxies: [
        {
          name: 'A',
          type: 'vmess',
          server: 'transport.example.org',
          port: 443,
          'ws-opts': { path: `/api?token=${MARK}` },
          'ws-path': `/user/${MARK}`,
        },
      ],
      'proxy-providers': {
        inline: {
          type: 'inline',
          payload: [
            {
              name: 'B',
              type: 'vless',
              'http-opts': { path: [`/${MARK}`, `/example?key=${MARK}`] },
            },
          ],
        },
      },
    };
    const before = structuredClone(config);
    const text = redacted(config);
    expect(text).not.toContain(MARK);
    const masked = reparse(text);
    expect(masked.proxies?.[0]?.['ws-opts']).toEqual({ path: REDACTED });
    expect(masked['proxy-providers']?.inline?.payload?.[0]?.['http-opts']).toEqual({
      path: [REDACTED, REDACTED],
    });
    expect(reparse(exportConfigYaml(config))).toEqual(before);
    expect(config).toEqual(before);
  });

  it('keeps the path of public rule lists but still removes their query', () => {
    const base = 'https://raw.githubusercontent.com/example/rules/main/ads.yaml';
    const config = reparse(
      redacted({
        'rule-providers': {
          open: { type: 'http', behavior: 'domain', url: base },
          signed: { type: 'http', behavior: 'domain', url: `${base}?token=${MARK}` },
        },
      }),
    );
    expect(config['rule-providers']?.open?.url).toBe(base);
    expect(config['rule-providers']?.signed?.url).toBe(`${base}?${REDACTED}`);
  });

  it('hides request headers other than harmless ones', () => {
    const text = redacted({
      proxies: [
        {
          name: 'A',
          type: 'vmess',
          server: 'a.example.com',
          port: 443,
          'ws-opts': { path: '/ws', headers: { Host: 'cdn.example.com', 'X-Key': MARK } },
        },
      ],
      'proxy-providers': {
        sub: {
          type: 'http',
          url: 'https://sub.example.com/a',
          header: {
            Authorization: [`Bearer ${MARK}`],
            'User-Agent': ['clash.meta', `See https://panel.example.com/o'connor?token=${MARK}`],
          },
        },
      },
    });
    expect(text).not.toContain(MARK);
    expect(text).toContain('Authorization');
    expect(text).toContain('clash.meta');
    expect(text).toContain('cdn.example.com');
  });

  it('hides nested, numeric and inline proxy secrets', () => {
    const text = redacted({
      proxies: [
        { name: 'N', type: 'http', server: 'n.example.com', port: 80, password: 90210777 as never },
        {
          name: 'P',
          type: 'ss',
          server: 'p.example.com',
          port: 80,
          plugin: 'shadow-tls',
          'plugin-opts': { host: 'cover.example.com', password: MARK },
        },
        {
          name: 'R',
          type: 'vless',
          server: 'r.example.com',
          port: 443,
          uuid: MARK,
          'reality-opts': { 'public-key': 'public', 'short-id': MARK },
        },
        { name: 'S', type: 'ssr', server: 's.example.com', port: 1, 'protocol-param': `1:${MARK}` },
        {
          name: 'H',
          type: 'hysteria',
          server: 'h.example.com',
          port: 1,
          obfs: MARK,
          auth_str: MARK,
        },
        {
          name: 'K',
          type: 'ssh',
          server: 'k.example.com',
          port: 22,
          'private-key-passphrase': MARK,
        },
      ],
      'proxy-providers': {
        inline: {
          type: 'inline',
          payload: [
            { name: 'I', type: 'trojan', server: 'i.example.com', port: 1, password: MARK },
          ],
        },
      },
    });
    expect(text).not.toContain(MARK);
    expect(text).not.toContain('90210777');
    // Keep the structure so the file still explains the setup.
    const proxies = reparse(text).proxies!;
    expect(proxies.map((p) => p.server)).toEqual(
      ['n', 'p', 'r', 's', 'h', 'k'].map((host) => `${host}.example.com`),
    );
    expect(proxies[1]?.['plugin-opts']).toEqual({ host: 'cover.example.com', password: REDACTED });
  });

  it('hides controller secrets, listener users and personal DNS endpoints', () => {
    const text = redacted({
      secret: MARK,
      authentication: [`user:${MARK}`],
      listeners: [
        { name: 'in', type: 'tuic', users: { [`${MARK}-uuid`]: MARK } },
        { name: 'in2', type: 'vmess', users: [{ username: 'x', uuid: MARK }] },
      ],
      dns: {
        nameserver: ['https://dns.example.com/dns-query', `https://dns.example.com/${MARK}`],
      },
    });
    expect(text).not.toContain(MARK);
    expect(text).toContain('https://dns.example.com/dns-query');
  });

  it('hides links embedded in names without breaking group references', () => {
    const name = `Renew at https://${MARK}:pa'ss@panel.example.com/o'connor?u=${MARK}`;
    const inline = `Plan https://sub.example.org/o'connor?u=${MARK}`;
    const config = reparse(
      redacted({
        proxies: [{ name, type: 'http', server: 'a.example.com', port: 80 }],
        'proxy-providers': {
          P: { type: 'inline', payload: [{ name: inline, type: 'http' }] },
        },
        'proxy-groups': [{ name: 'G', type: 'select', proxies: [name] }],
        rules: [`DOMAIN,office.test,${inline}`, `MATCH,${name}`],
      }),
    );
    expect(config.proxies?.[0]?.name).not.toContain(MARK);
    expect(config['proxy-groups']?.[0]?.proxies).toEqual([config.proxies?.[0]?.name]);
    expect(config.rules?.join(' ')).not.toContain(MARK);
    expect(config.rules).toEqual([
      `DOMAIN,office.test,${config['proxy-providers']?.P?.payload?.[0]?.name}`,
      `MATCH,${config.proxies?.[0]?.name}`,
    ]);
  });

  it('leaves routing data, test URLs, flags and the input unchanged', () => {
    const config: MihomoConfig = {
      proxies: [
        {
          name: 'A',
          type: 'http',
          server: 'a.example.com',
          port: 80,
          username: '',
          'skip-cert-verify': true,
        },
      ],
      'proxy-groups': [
        { name: 'G', type: 'url-test', proxies: ['A'], url: 'http://www.gstatic.com/generate_204' },
      ],
      rules: ['DOMAIN-SUFFIX,example.com,G', 'DOMAIN-REGEX,^https?://token,G', 'MATCH,G'],
    };
    const before = structuredClone(config);
    expect(reparse(redacted(config))).toEqual(before);
    expect(config).toEqual(before);
  });

  it('keeps every secret in an ordinary export', () => {
    const url = `https://u:${MARK}@sub.example.com/${MARK}?token=${MARK}`;
    const config: MihomoConfig = {
      secret: MARK,
      proxies: [{ name: 'A', type: 'http', server: 'a.example.com', port: 1, password: MARK }],
      'proxy-providers': { s: { type: 'http', url } },
      'rule-providers': { r: { type: 'http', behavior: 'domain', url } },
    };
    expect(reparse(exportConfigYaml(config))).toEqual(config);
  });

  it('redacts manual proxies merged from the overlay', () => {
    const text = exportConfigYaml(buildPresetConfig([], 'gfw'), {
      redact: true,
      primaryGroup: PRIMARY_GROUP,
      overlay: {
        proxies: [{ name: 'M', type: 'http', server: 'm.example.com', port: 1, password: MARK }],
      },
    });
    expect(text).toContain('m.example.com');
    expect(text).not.toContain(MARK);
  });
});

describe('Export with manual proxies', () => {
  it.each(['inline', 'http'])('keeps %s provider targets distinct from manual ones', (type) => {
    const payload = [{ name: 'Office', type: 'http', server: 'provider.example.org', port: 80 }];
    const providerProxies = { P: payload };
    const config: MihomoConfig = {
      'proxy-providers': {
        P: type === 'inline' ? { type, payload } : { type, url: 'https://provider.example.org/' },
      },
      'proxy-groups': [{ name: 'Main', type: 'select', use: ['P'] }],
      rules: ['DOMAIN,office.test,Office', 'MATCH,Main'],
    };
    const overlay = {
      proxies: [{ name: 'Office', type: 'http', server: 'manual.example.org', port: 80 }],
    };
    const input = { providerProxies, platform: 'chromium' as const };
    const { manualNames } = resolveConfig({ config, overlay, ...input }).value;
    const manual = manualNames[0]!;
    expect(manual).not.toBe('Office');
    const exported = reparse(
      exportConfigYaml(config, {
        primaryGroup: 'Main',
        overlay: { ...overlay, rules: [`DOMAIN,manual.test,${manual}`] },
        // Standalone exports can resolve inline payloads. Downloads require the runtime names.
        ...(type === 'http' ? { manualNames } : {}),
      }),
    );
    const result = resolveConfig({ config: exported, ...input }).value;
    expect(result.proxies.get('Office')?.proxy.server).toBe('provider.example.org');
    expect(result.proxies.get(manual)?.proxy.server).toBe('manual.example.org');
    expect(result.groups.get('Main')?.members).toEqual([manual, 'Office']);
    expect(result.rules.every((rule) => !rule.skip)).toBe(true);
  });

  it('keeps a manual proxy whose name is already taken, under the name shown in the UI', () => {
    const config = buildPresetConfig(
      [{ name: 'A', type: 'http', server: 'profile.example.com', port: 80 }],
      'cn',
    );
    const overlay = {
      proxies: [{ name: 'A', type: 'http', server: 'manual.example.com', port: 80 }],
    };
    const exported = reparse(exportConfigYaml(config, { overlay, primaryGroup: PRIMARY_GROUP }));
    const shown = resolveConfig({ config, overlay, platform: 'chromium' }).value;
    expect(exported.proxies?.map((p) => p.server)).toEqual([
      'profile.example.com',
      'manual.example.com',
    ]);
    const manual = exported.proxies![1]!.name;
    expect([...shown.proxies.keys()]).toContain(manual);
    expect(exported['proxy-groups']?.[0]?.proxies?.[0]).toBe(manual);
  });
});
