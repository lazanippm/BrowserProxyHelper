import { describe, expect, it } from 'vitest';
import {
  parseClashConfig,
  parseContentDispositionName,
  parseRuleLine,
  parseRuleSetText,
  parseShareLink,
  parseShareLinks,
  parseSubscription,
  parseUpdateInterval,
  parseUserinfo,
  proxyUsability,
} from '../src/index.ts';

describe('Clash YAML', () => {
  it('supports anchors, aliases and the << merge key', () => {
    const { value, diagnostics } = parseClashConfig(`
base: &base { type: url-test, url: http://cp.cloudflare.com/generate_204, interval: 300 }
proxies:
  - { name: A, type: http, server: a.com, port: "443", tls: true }
proxy-groups:
  - { name: G, <<: *base, proxies: [A] }
rules: [MATCH,G]
`);
    expect(diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(value?.proxies?.[0]).toMatchObject({ name: 'A', type: 'http', port: 443, tls: true });
    expect(value?.['proxy-groups']?.[0]).toMatchObject({
      name: 'G',
      type: 'url-test',
      interval: 300,
    });
    expect(value?.base).toBeDefined(); // Preserve unknown top-level fields.
  });

  it('skips invalid proxies and duplicate names with diagnostics', () => {
    const { value, diagnostics } = parseClashConfig(`
proxies:
  - { name: A, type: http, server: a.com, port: 80 }
  - { name: A, type: http, server: b.com, port: 80 }
  - { type: http }
  - { name: DIRECT, type: http, server: c.com, port: 80 }
`);
    expect(value?.proxies?.map((p) => p.server)).toEqual(['a.com']);
    expect(diagnostics.map((d) => d.code)).toEqual([
      'proxy.duplicate-name',
      'proxy.invalid',
      'proxy.duplicate-name',
    ]);
  });

  it('reports the line number for syntax errors', () => {
    const { value, diagnostics } = parseClashConfig('proxies:\n  - [unclosed\n');
    expect(value).toBeNull();
    expect(diagnostics[0]?.code).toBe('yaml.syntax');
  });
});

describe('Share links', () => {
  it('http / https / socks5', () => {
    expect(parseShareLink('https://u:p@hk.example.com:8443#%E9%A6%99%E6%B8%AF')).toEqual({
      ok: true,
      proxy: {
        name: '香港',
        type: 'http',
        server: 'hk.example.com',
        port: 8443,
        tls: true,
        username: 'u',
        password: 'p',
      },
    });
    expect(parseShareLink('http://1.2.3.4')).toMatchObject({ ok: true, proxy: { port: 80 } });
    const v2rayN = `socks://${Buffer.from('user:pass').toString('base64')}@s.com:1080#S`;
    expect(parseShareLink(v2rayN)).toMatchObject({
      ok: true,
      proxy: { type: 'socks5', username: 'user', password: 'pass', port: 1080 },
    });
  });

  it('maps SS (SIP002 and legacy), VMess, Trojan, VLESS, HY2 and TUIC to mihomo fields', () => {
    const sip002 = `ss://${Buffer.from('aes-256-gcm:pw').toString('base64')}@s.com:8388#SS`;
    expect(parseShareLink(sip002)).toMatchObject({
      ok: true,
      proxy: { type: 'ss', cipher: 'aes-256-gcm', password: 'pw', port: 8388 },
    });
    const legacy = `ss://${Buffer.from('chacha20-ietf-poly1305:pw@s.com:443').toString('base64')}#Old`;
    expect(parseShareLink(legacy)).toMatchObject({
      ok: true,
      proxy: { name: 'Old', server: 's.com', port: 443 },
    });
    const vmess = `vmess://${Buffer.from(JSON.stringify({ ps: 'V', add: 'v.com', port: '443', id: 'uuid-1', aid: 0, net: 'ws', tls: 'tls' })).toString('base64')}`;
    expect(parseShareLink(vmess)).toMatchObject({
      ok: true,
      proxy: { name: 'V', type: 'vmess', uuid: 'uuid-1', network: 'ws', tls: true },
    });
    expect(parseShareLink('trojan://pw@t.com:443?sni=x.com#T')).toMatchObject({
      ok: true,
      proxy: { type: 'trojan', password: 'pw', sni: 'x.com' },
    });
    expect(parseShareLink('vless://id@l.com:443?security=reality&type=grpc#L')).toMatchObject({
      ok: true,
      proxy: { type: 'vless', uuid: 'id', tls: true, network: 'grpc' },
    });
    expect(parseShareLink('hy2://auth@h.com:443#H')).toMatchObject({
      ok: true,
      proxy: { type: 'hysteria2', password: 'auth' },
    });
    expect(parseShareLink('tuic://id:pw@u.com:443#U')).toMatchObject({
      ok: true,
      proxy: { type: 'tuic', uuid: 'id', password: 'pw' },
    });
  });

  it('numbers duplicate names and reports unrecognized lines', () => {
    const { value, diagnostics } = parseShareLinks(
      'http://a.com:80#X\nhttp://b.com:80#X\nnot a link\n',
    );
    expect(value.map((p) => p.name)).toEqual(['X', 'X 2']);
    expect(diagnostics).toHaveLength(1);
  });

  it('distinguishes HTTPS and SOCKS5 authentication on Chromium and Firefox', () => {
    expect(
      proxyUsability({ name: 'a', type: 'http', server: 'a', port: 443, tls: true }, 'chromium'),
    ).toMatchObject({ usable: true, kind: 'HTTPS' });
    const socksAuth = {
      name: 's',
      type: 'socks5',
      server: 's',
      port: 1080,
      username: 'u',
      password: 'p',
    };
    expect(proxyUsability(socksAuth, 'chromium').usable).toBe(false);
    expect(proxyUsability(socksAuth, 'firefox')).toMatchObject({ usable: true, kind: 'SOCKS5' });
    expect(
      proxyUsability({ name: 'v', type: 'vmess', server: 'v', port: 1 }, 'firefox').usable,
    ).toBe(false);
  });
});

describe('Subscriptions', () => {
  it('detects Clash YAML, Base64 links, plain links and HTML', () => {
    expect(
      parseSubscription('proxies:\n  - {name: A, type: http, server: a, port: 1}\n').value.format,
    ).toBe('clash');
    const links = 'http://a.com:80#A\nvmess://xxx';
    expect(parseSubscription(Buffer.from(links).toString('base64')).value.format).toBe(
      'base64-links',
    );
    expect(parseSubscription(links).value).toMatchObject({
      format: 'links',
      proxies: [{ name: 'A' }],
    });
    expect(parseSubscription('<!DOCTYPE html><html></html>').value.format).toBe('html');
    expect(parseSubscription('').value.format).toBe('empty');
  });

  it('parses response headers', () => {
    expect(parseUserinfo('upload=1; download=2; total=1073741824; expire=1767196800')).toEqual({
      upload: 1,
      download: 2,
      total: 1073741824,
      expire: 1767196800,
    });
    expect(parseUpdateInterval('24')).toBe(86400);
    expect(
      parseContentDispositionName("attachment; filename*=UTF-8''%E6%9C%BA%E5%9C%BA.yaml"),
    ).toBe('机场');
    expect(parseContentDispositionName('attachment; filename="My.yaml"')).toBe('My');
  });
});

describe('Rules', () => {
  it('parses simple rules, parameters and aliases', () => {
    expect(parseRuleLine('IP-CIDR6,2620:0:2d0:200::7/32,auto,no-resolve')).toMatchObject({
      ok: true,
      rule: { type: 'IP-CIDR', payload: '2620:0:2d0:200::7/32', target: 'auto', noResolve: true },
    });
    expect(parseRuleLine('FINAL,DIRECT')).toMatchObject({
      ok: true,
      rule: { type: 'MATCH', target: 'DIRECT' },
    });
    expect(parseRuleLine('DOMAIN-SUFFIX,a.com')).toMatchObject({ ok: false });
  });

  it('parses nested logical rules', () => {
    const r = parseRuleLine(
      'AND,((OR,((DOMAIN,a.com),(DOMAIN-SUFFIX,b.com))),(NOT,((DST-PORT,80)))),PROXY',
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rule.target).toBe('PROXY');
    expect(r.rule.children?.map((c) => c.type)).toEqual(['OR', 'NOT']);
    expect(r.rule.children?.[0]?.children?.map((c) => c.payload)).toEqual(['a.com', 'b.com']);
    expect(r.rule.children?.[1]?.children?.[0]).toMatchObject({ type: 'DST-PORT', payload: '80' });
  });

  it('reports unbalanced parentheses', () => {
    expect(parseRuleLine('AND,((DOMAIN,a.com),PROXY').ok).toBe(false);
  });
});

describe('Rule sets', () => {
  it('parses plain text and YAML', () => {
    expect(parseRuleSetText('# c\n+.a.com\n\nb.com\n', 'domain', 'text').value.entries).toEqual([
      '+.a.com',
      'b.com',
    ]);
    expect(parseRuleSetText("payload:\n  - '1.0.0.0/8'\n", 'ipcidr', 'yaml').value.entries).toEqual(
      ['1.0.0.0/8'],
    );
    expect(parseRuleSetText('x', 'domain', 'mrs').diagnostics[0]?.code).toBe(
      'rule-set.mrs-unsupported',
    );
  });
});
