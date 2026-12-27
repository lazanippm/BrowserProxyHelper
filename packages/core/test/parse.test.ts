import { describe, expect, it } from 'vitest';
import {
  checkManualProxy,
  parseClashConfig,
  parseCondition,
  parseContentDispositionName,
  parseProxyAddress,
  parseProxyLine,
  parseRuleLine,
  parseRuleSetText,
  parseShareLink,
  parseShareLinks,
  parseSubscription,
  parseUpdateInterval,
  parseUserinfo,
  proxyUsability,
  replaceRuleTarget,
} from '../src/index.ts';

describe('proxyUsability', () => {
  it('explains unsupported proxies without internal document references', () => {
    const proxies = [
      { name: 'A', type: 'vless', server: 'a.com', port: 1 },
      { name: 'B', type: 'socks5', server: 'b.com', port: 1, username: 'u' },
    ];
    for (const proxy of proxies) {
      const result = proxyUsability(proxy, 'chromium');
      expect(result.usable).toBe(false);
      if (!result.usable) expect(result.reason).not.toMatch(/COMPAT|ADR|\(S\d/);
    }
  });
});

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

  /** Parse a link and leave out what every proxy has. */
  const fieldsOf = (link: string) => {
    const result = parseShareLink(link);
    if (!result?.ok) throw new Error(result?.reason ?? 'Not a link');
    const fields: Record<string, unknown> = { ...result.proxy };
    for (const key of ['name', 'type', 'server', 'port']) delete fields[key];
    return { ...fields, ...(result.unconverted ? { unconverted: result.unconverted } : {}) };
  };
  const base64 = (text: string) => Buffer.from(text).toString('base64');

  it('keeps TLS, Reality and flow settings of VLESS links', () => {
    expect(
      fieldsOf(
        'vless://id@l.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.example.com&fp=chrome&pbk=KEY&sid=6e10&spx=%2F&type=tcp&headerType=none#L',
      ),
    ).toEqual({
      uuid: 'id',
      udp: true,
      flow: 'xtls-rprx-vision',
      tls: true,
      servername: 'www.example.com',
      'client-fingerprint': 'chrome',
      'reality-opts': { 'public-key': 'KEY', 'short-id': '6e10' },
    });
  });

  it('keeps the transport settings of links', () => {
    const query = 'security=tls&host=cdn.example&path=%2Fws%3Fed%3D2048';
    expect(fieldsOf(`vless://id@l.com:443?type=ws&${query}`)).toMatchObject({
      network: 'ws',
      'ws-opts': {
        path: '/ws',
        headers: { Host: 'cdn.example' },
        'max-early-data': 2048,
        'early-data-header-name': 'Sec-WebSocket-Protocol',
      },
    });
    expect(fieldsOf('trojan://a:b@t.com:443?type=httpupgrade&path=%2Fup&allowInsecure=1')).toEqual({
      password: 'a:b',
      udp: true,
      'skip-cert-verify': true,
      network: 'ws',
      'ws-opts': { path: '/up', 'v2ray-http-upgrade': true },
    });
    expect(fieldsOf('vless://id@l.com:443?type=grpc&serviceName=svc&mode=gun')).toMatchObject({
      network: 'grpc',
      'grpc-opts': { 'grpc-service-name': 'svc' },
    });
    expect(fieldsOf('vless://id@l.com:443?type=xhttp&path=%2Fx&mode=packet-up')).toMatchObject({
      network: 'xhttp',
      'xhttp-opts': { path: '/x', mode: 'packet-up' },
    });
    expect(fieldsOf('vless://id@l.com:80?type=tcp&headerType=http&host=a.com,b.com')).toMatchObject(
      {
        network: 'http',
        'http-opts': { path: ['/'], headers: { Host: ['a.com', 'b.com'] } },
      },
    );
  });

  it('keeps the settings of VMess links in both forms', () => {
    const data = {
      v: '2',
      ps: 'V',
      add: 'v.com',
      port: 443,
      id: 'uuid-1',
      scy: 'auto',
      tls: 'tls',
    };
    const link = (extra: object) => `vmess://${base64(JSON.stringify({ ...data, ...extra }))}`;
    expect(
      fieldsOf(
        link({
          net: 'ws',
          type: 'none',
          host: 'cdn.example',
          path: '/ws',
          sni: 's.example',
          alpn: 'h2,http/1.1',
        }),
      ),
    ).toEqual({
      uuid: 'uuid-1',
      alterId: 0,
      cipher: 'auto',
      udp: true,
      tls: true,
      servername: 's.example',
      alpn: ['h2', 'http/1.1'],
      network: 'ws',
      'ws-opts': { path: '/ws', headers: { Host: 'cdn.example' } },
    });
    expect(fieldsOf(link({ net: 'grpc', type: 'gun', path: 'svc' }))).toMatchObject({
      'grpc-opts': { 'grpc-service-name': 'svc' },
    });
    expect(fieldsOf(link({ net: 'h2', host: 'a.com', path: '/h' }))).toMatchObject({
      network: 'h2',
      'h2-opts': { host: ['a.com'], path: '/h' },
    });
    expect(fieldsOf('vmess://uuid-1@v.com:443?encryption=zero&security=tls&type=tcp#V')).toEqual({
      uuid: 'uuid-1',
      alterId: 0,
      cipher: 'zero',
      udp: true,
      tls: true,
    });
  });

  it('converts Shadowsocks plugins', () => {
    const link = (plugin: string) =>
      `ss://${base64('aes-256-gcm:pw')}@s.com:8388/?plugin=${encodeURIComponent(plugin)}`;
    expect(fieldsOf(link('obfs-local;obfs=tls;obfs-host=www.example.com'))).toMatchObject({
      plugin: 'obfs',
      'plugin-opts': { mode: 'tls', host: 'www.example.com' },
    });
    expect(fieldsOf(link('v2ray-plugin;tls;host=a.com;path=/a\\;b\\=c;mux=0'))).toEqual({
      cipher: 'aes-256-gcm',
      password: 'pw',
      udp: true,
      plugin: 'v2ray-plugin',
      'plugin-opts': { mode: 'websocket', tls: true, host: 'a.com', path: '/a;b=c', mux: false },
    });
    expect(fieldsOf(link('other;key=hush')).unconverted).toEqual(['plugin=other']);
  });

  it('keeps the settings of Hysteria 2, TUIC and AnyTLS links', () => {
    const pin = 'ab'.repeat(32);
    expect(
      fieldsOf(
        `hysteria2://us%40er:pw@h.com:443,5000-6000/?sni=h.example&insecure=1&obfs=salamander&obfs-password=op&pinSHA256=${pin}#H`,
      ),
    ).toEqual({
      password: 'us@er:pw',
      ports: '443,5000-6000',
      obfs: 'salamander',
      'obfs-password': 'op',
      sni: 'h.example',
      'skip-cert-verify': true,
      fingerprint: pin,
    });
    expect(parseShareLink('hy2://pw@h.com?sni=x')).toMatchObject({ proxy: { port: 443 } });
    expect(
      fieldsOf(
        'tuic://id:pw@u.com:443?congestion_control=bbr&udp_relay_mode=native&alpn=h3&insecure=0',
      ),
    ).toEqual({
      uuid: 'id',
      password: 'pw',
      'congestion-controller': 'bbr',
      'udp-relay-mode': 'native',
      alpn: ['h3'],
    });
    expect(parseShareLink('anytls://pw@a.com:443/?sni=a.example#A')).toEqual({
      ok: true,
      proxy: {
        name: 'A',
        type: 'anytls',
        server: 'a.com',
        port: 443,
        password: 'pw',
        udp: true,
        sni: 'a.example',
      },
    });
  });

  it('reports settings without a counterpart once, and never their values', () => {
    const { value, diagnostics } = parseShareLinks(
      [
        'vless://id@a.com:443?type=kcp&seed=hush&security=tls#A',
        'vless://id@b.com:443?type=xhttp&extra=hush&security=tls#B',
        'vless://id@c.com:443?type=ws&security=tls#C',
      ].join('\n'),
    );
    expect(value).toHaveLength(3);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        level: 'warn',
        code: 'link.partial',
        message: 'Settings that Mihomo has no counterpart for: type=kcp, seed, extra. Links: 2',
      }),
    ]);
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

  it('keeps commas inside a regular expression, as mihomo does', () => {
    const raw = 'DOMAIN-REGEX,^cdn[0-9]{1,3}\\.a\\.com$, Old';
    const result = parseRuleLine(raw);
    expect(result).toMatchObject({
      ok: true,
      rule: { type: 'DOMAIN-REGEX', payload: '^cdn[0-9]{1,3}\\.a\\.com$', target: 'Old' },
    });
    if (result.ok)
      expect(replaceRuleTarget(raw, result.rule, 'New')).toBe(
        'DOMAIN-REGEX,^cdn[0-9]{1,3}\\.a\\.com$, New',
      );
    expect(parseCondition('DOMAIN-REGEX,^a{1,3}$')).toMatchObject({ payload: '^a{1,3}$' });
    expect(parseRuleLine('AND,((DOMAIN-REGEX,^a{1,3}$),(DST-PORT,80)),P')).toMatchObject({
      ok: true,
      rule: { target: 'P', children: [{ payload: '^a{1,3}$' }, { payload: '80' }] },
    });
    expect(parseRuleLine('DOMAIN-REGEX,^a$')).toMatchObject({ ok: false });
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
  });
});

describe('Broken configurations', () => {
  it('points to the YAML line instead of reporting an unknown format', () => {
    const { value, diagnostics } = parseSubscription(
      'mode: rule\nproxies:\n  - { name: A\nrules: []',
    );
    expect(value).toMatchObject({ config: null, proxies: [] });
    expect(diagnostics[0]).toMatchObject({ level: 'error', code: 'yaml.syntax' });
    expect(diagnostics[0]?.path).toMatch(/^Line \d+$/);
    expect(parseSubscription('hello there').diagnostics[0]?.code).toBe(
      'subscription.unknown-format',
    );
  });
});

describe('Manual proxies', () => {
  const proxy = { name: '', type: 'http', server: 'proxy.example.com', port: 8080 };

  it('accepts host names and IP addresses and fills in a missing name', () => {
    for (const server of ['proxy.example.com', 'localhost', '127.0.0.1', '[2001:db8::1]']) {
      expect(checkManualProxy({ ...proxy, server: ` ${server} ` }, []).ok, server).toBe(true);
    }
    expect(
      checkManualProxy({ ...proxy, server: '[2001:db8::1]', 'skip-cert-verify': true }, []),
    ).toEqual({
      ok: true,
      proxy: {
        name: '2001:db8::1:8080',
        type: 'http',
        server: '2001:db8::1',
        port: 8080,
        'skip-cert-verify': true,
      },
    });
  });

  it('names the field that needs attention', () => {
    const field = (change: object, others = [] as (typeof proxy)[]) => {
      const result = checkManualProxy({ ...proxy, ...change }, others);
      return result.ok ? null : result.field;
    };
    for (const server of ['', 'http://a.example', 'a.example/path', 'a b', '999.1.1.1', 'a:80']) {
      expect(field({ server }), server).toBe('server');
    }
    for (const port of [0, 65536, 1.5, NaN]) expect(field({ port }), String(port)).toBe('port');
    expect(field({ name: 'A' }, [{ ...proxy, name: 'A' }])).toBe('name');
  });

  it('reads lists of links and plain addresses', () => {
    const list = `
# Provider list
gate.example:7000:demo-1:secret
gate.example:7000:demo-2:secret
demo:secret@10.0.0.1:8080
[2001:db8::1]:1080
socks5://10.0.0.2:1080#Named
`;
    const parse = (type: 'http' | 'https' | 'socks5') =>
      parseShareLinks(list, (line) => parseProxyLine(line, type));
    const { value, diagnostics } = parse('http');
    expect(diagnostics).toEqual([]);
    expect(value).toEqual([
      {
        name: 'gate.example:7000',
        type: 'http',
        server: 'gate.example',
        port: 7000,
        username: 'demo-1',
        password: 'secret',
      },
      expect.objectContaining({ name: 'gate.example:7000 2', username: 'demo-2' }),
      expect.objectContaining({ name: '10.0.0.1:8080', username: 'demo', password: 'secret' }),
      { name: '2001:db8::1:1080', type: 'http', server: '2001:db8::1', port: 1080 },
      expect.objectContaining({ name: 'Named', type: 'socks5' }),
    ]);
    // The choice covers only addresses without a protocol.
    expect(parse('https').value.map((p) => [p.type, p.tls])).toEqual([
      ...Array.from({ length: 4 }, () => ['http', true]),
      ['socks5', undefined],
    ]);
    expect(parse('socks5').value.every((p) => p.type === 'socks5' && !p.tls)).toBe(true);
  });

  it('refuses list lines without a usable address', () => {
    for (const line of ['gate.example', 'not a line', 'gate.example:x', 'a,b,c'])
      expect(parseProxyLine(line, 'http'), line).toBeNull();
    for (const line of ['gate.example:0', 'gate.example:70000', '999.1.1.1:80', 'socks5://bad'])
      expect(parseProxyLine(line, 'http')?.ok, line).toBe(false);
  });

  it('splits pasted addresses into fields', () => {
    const base = { name: '', type: '', server: '127.0.0.1', port: 7890 };
    const login = { username: 'demo', password: 'pa:ss' };
    expect(parseProxyAddress('127.0.0.1:7890')).toEqual(base);
    expect(parseProxyAddress('[::1]:7890')).toEqual({ ...base, server: '::1' });
    expect(parseProxyAddress('127.0.0.1:7890:demo:pa:ss')).toEqual({ ...base, ...login });
    expect(parseProxyAddress('127.0.0.1:7890:demo:p@ss')).toEqual({
      ...base,
      username: 'demo',
      password: 'p@ss',
    });
    expect(parseProxyAddress('127.0.0.1:7890:demo@example.org:3128')).toEqual({
      ...base,
      username: 'demo@example.org',
      password: '3128',
    });
    expect(parseProxyAddress('demo:pa:ss@127.0.0.1:7890')).toEqual({ ...base, ...login });
    expect(parseProxyAddress('socks5://127.0.0.1:7890#Desk')).toEqual({
      ...base,
      name: 'Desk',
      type: 'socks5',
    });
    expect(parseProxyAddress('https://proxy.example.com')).toEqual({
      name: '',
      type: 'http',
      tls: true,
      server: 'proxy.example.com',
      port: 443,
    });
    for (const text of ['127.0.0.1', 'proxy.example.com', '2001:db8::1', '', 'magnet://x']) {
      expect(parseProxyAddress(text), text).toBeNull();
    }
  });
});
