import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AUTO_GROUP,
  buildPresetConfig,
  exportConfigYaml,
  parseClashConfig,
  PRIMARY_GROUP,
  REDACTED,
  resolveConfig,
  type MihomoConfig,
} from '../src/index.ts';

const airport = (() => {
  const { value } = parseClashConfig(
    readFileSync(new URL('./fixtures/airport.yaml', import.meta.url), 'utf8'),
  );
  if (!value) throw new Error('Failed to parse the fixture');
  return value;
})();

describe('resolveConfig with a sample subscription', () => {
  const { value: eff, diagnostics } = resolveConfig({ config: airport, platform: 'chromium' });

  it('allows HTTPS and plain SOCKS5 but excludes authenticated SOCKS5, VMess, SS and Trojan on Chromium', () => {
    const usable = [...eff.proxies.values()].filter((p) => p.usable).map((p) => p.name);
    expect(usable).toEqual(['🇭🇰 香港 01', '🇭🇰 香港 02', '🇯🇵 日本 01']);
    expect(eff.proxies.get('🇺🇸 美国 01')?.reason).toContain('Chromium');
  });

  it('allows authenticated SOCKS5 on Firefox', () => {
    const ff = resolveConfig({ config: airport, platform: 'firefox' }).value;
    expect(ff.proxies.get('🇺🇸 美国 01')?.usable).toBe(true);
  });

  it('expands YAML merge keys and filters include-all-proxies members', () => {
    expect(eff.groups.get('📺 流媒体')?.members).toEqual([
      '🚀 节点选择',
      '♻️ 自动选择',
      '🎯 全球直连',
    ]);
    expect(eff.groups.get('♻️ 自动选择')).toMatchObject({
      type: 'url-test',
      interval: 300,
      tolerance: 50,
    });
    expect(eff.groups.get('🇸🇬 狮城节点')?.members).toEqual(['🇸🇬 新加坡 01']);
    expect(eff.groups.get('🔗 链式')?.supported).toBe(false);
  });

  it('takes the primary group from MATCH and synthesizes a missing GLOBAL group', () => {
    expect(eff.settings.primaryGroup).toBe('🐟 漏网之鱼');
    expect(eff.groups.get('GLOBAL')?.synthetic).toBe(true);
  });

  it('skips unsupported rules and missing targets and registers implicit GEOSITE and GEOIP lists', () => {
    const skipped = eff.rules.filter((r) => r.skip).map((r) => r.rule?.type ?? r.raw);
    expect(skipped).toEqual(['PROCESS-NAME', 'DOMAIN']);
    expect([...eff.ruleProviders.keys()]).toEqual(['ads', 'streaming', 'geosite:cn', 'geoip:cn']);
    expect(eff.ruleProviders.get('geosite:cn')?.url).toBe(
      'https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.list',
    );
    expect(diagnostics.some((d) => d.code === 'rule.unknown-target')).toBe(true);
  });

  it('reports unsupported relay groups', () => {
    expect(diagnostics.some((d) => d.code === 'group.unsupported')).toBe(true);
  });
});

describe('resolveConfig with overlays and providers', () => {
  it('places manual proxies first in the primary group and applies site and custom rules before profile rules', () => {
    const config = buildPresetConfig(
      [{ name: 'A', type: 'http', server: 'a.com', port: 80 }],
      'gfw',
    );
    const { value } = resolveConfig({
      config,
      platform: 'chromium',
      overlay: {
        proxies: [{ name: 'M', type: 'http', server: 'm.com', port: 8080 }],
        rules: ['DOMAIN,x.com,DIRECT'],
        siteRules: [{ domain: 'chatgpt.com', action: 'proxy' }],
      },
    });
    expect(value.groups.get(PRIMARY_GROUP)?.members[0]).toBe('M');
    expect(value.rules.map((r) => r.raw)).toEqual([
      'DOMAIN-SUFFIX,chatgpt.com,PROXY',
      'DOMAIN,x.com,DIRECT',
      'GEOSITE,gfw,PROXY',
      'MATCH,DIRECT',
    ]);
  });

  it('keeps provider downloads out of user routing rules', () => {
    const { value } = resolveConfig({
      config: {
        ...buildPresetConfig([], 'gfw'),
        'rule-providers': {
          cdn: { type: 'http', behavior: 'domain', url: 'http://cdn.lists.com/list.txt' },
          ip: { type: 'http', behavior: 'domain', url: 'http://192.0.2.1/list.txt' },
        },
        rules: ['DOMAIN-SUFFIX,lists.com,DIRECT'],
      },
      platform: 'chromium',
      overlay: { rules: ['DOMAIN,x.com,DIRECT'] },
    });
    expect(value.rules.map((r) => `${r.origin}: ${r.raw}`)).toEqual([
      'overlay: DOMAIN,x.com,DIRECT',
      'config: DOMAIN-SUFFIX,lists.com,DIRECT',
    ]);
  });

  it('tests manual proxies in the generated automatic group instead of connecting directly', () => {
    const config = buildPresetConfig([], 'gfw');
    const overlay = { proxies: [{ name: 'M', type: 'http', server: 'm.com', port: 8080 }] };
    const auto = (input: object) =>
      resolveConfig({ config, platform: 'chromium', ...input }).value.groups.get(AUTO_GROUP)
        ?.members;
    expect(auto({ overlay, generated: true })).toEqual(['M']);
    expect(auto({ generated: true })).toEqual(['DIRECT']);
    // A profile may use the same group name for its own purpose.
    expect(auto({ overlay })).toEqual(['DIRECT']);

    const exported = parseClashConfig(
      exportConfigYaml(config, { overlay, primaryGroup: PRIMARY_GROUP, generated: true }),
    ).value!;
    expect(exported['proxy-groups']?.find((g) => g.name === AUTO_GROUP)?.proxies).toEqual(['M']);
  });

  it('renames manual proxies that conflict with existing names', () => {
    const config = buildPresetConfig(
      [{ name: 'A', type: 'http', server: 'a.com', port: 80 }],
      'cn',
    );
    const { value } = resolveConfig({
      config,
      platform: 'chromium',
      overlay: { proxies: [{ name: 'A', type: 'http', server: 'b.com', port: 80 }] },
    });
    expect([...value.proxies.keys()]).toContain('A（手动）');
  });

  it('applies provider use, filters and name overrides', () => {
    const config: MihomoConfig = {
      'proxy-providers': {
        sub: {
          type: 'http',
          url: 'https://sub.example.com/x',
          filter: '(?i)hk',
          override: { 'additional-prefix': '[订阅] ' },
        },
      },
      'proxy-groups': [{ name: 'G', type: 'select', use: ['sub'] }],
      rules: ['MATCH,G'],
    };
    const { value } = resolveConfig({
      config,
      platform: 'chromium',
      providerProxies: {
        sub: [
          { name: 'HK 1', type: 'http', server: 'h.com', port: 80 },
          { name: 'JP 1', type: 'http', server: 'j.com', port: 80 },
        ],
      },
    });
    expect(value.groups.get('G')?.members).toEqual(['[订阅] HK 1']);
    expect(value.proxies.get('[订阅] HK 1')?.origin).toBe('provider');
  });

  it('detects and breaks group reference cycles', () => {
    const config: MihomoConfig = {
      'proxy-groups': [
        { name: 'A', type: 'select', proxies: ['B', 'DIRECT'] },
        { name: 'B', type: 'select', proxies: ['A', 'DIRECT'] },
      ],
      rules: ['MATCH,A'],
    };
    const { value, diagnostics } = resolveConfig({ config, platform: 'chromium' });
    expect(diagnostics.some((d) => d.code === 'group.cycle')).toBe(true);
    expect(value.groups.get('B')?.members).toEqual(['DIRECT']);
  });
});

describe('Export', () => {
  it('round-trips the config structure and preserves x-proxyhelper', () => {
    const config: MihomoConfig = {
      ...airport,
      'x-proxyhelper': { version: 1, 'primary-group': '🚀 节点选择' },
    };
    const reparsed = parseClashConfig(exportConfigYaml(config)).value;
    expect(reparsed).toEqual(JSON.parse(JSON.stringify(config)));
  });

  it('masks passwords, UUIDs and subscription URL paths', () => {
    const text = exportConfigYaml(
      {
        proxies: [
          { name: 'A', type: 'http', server: 'a.com', port: 1, username: 'u', password: 'secret' },
        ],
        'proxy-providers': { s: { type: 'http', url: 'https://sub.example.com/api/v1/token123' } },
      },
      { redact: true },
    );
    expect(text).not.toContain('secret');
    expect(text).not.toContain('token123');
    expect(text).toContain(REDACTED);
    expect(text).toContain('https://sub.example.com/');
  });

  it('merges manual proxies into the primary group and puts site rules first', () => {
    const config = buildPresetConfig([], 'gfw');
    const text = exportConfigYaml(config, {
      overlay: {
        proxies: [{ name: 'M', type: 'http', server: 'm.com', port: 80 }],
        siteRules: [{ domain: 'a.com', action: 'direct' }],
      },
      primaryGroup: PRIMARY_GROUP,
    });
    const reparsed = parseClashConfig(text).value!;
    expect(reparsed.proxies?.map((p) => p.name)).toEqual(['M']);
    expect(reparsed['proxy-groups']?.[0]?.proxies?.[0]).toBe('M');
    expect(reparsed.rules?.[0]).toBe('DOMAIN-SUFFIX,a.com,DIRECT');
  });

  it('keeps notes among custom rules out of routing and exports', () => {
    const config = buildPresetConfig([], 'gfw');
    const overlay = { rules: ['# Work', '', 'DOMAIN,a.com,DIRECT', '  # DOMAIN,b.com,DIRECT'] };
    const { value, diagnostics } = resolveConfig({ config, overlay, platform: 'chromium' });
    expect(value.rules.filter((r) => r.origin === 'overlay').map((r) => r.raw)).toEqual([
      'DOMAIN,a.com,DIRECT',
    ]);
    expect(diagnostics.filter((d) => d.code === 'rule.invalid')).toEqual([]);
    const exported = parseClashConfig(exportConfigYaml(config, { overlay })).value;
    expect(exported?.rules).toEqual(['DOMAIN,a.com,DIRECT', ...config.rules!]);
  });
});
