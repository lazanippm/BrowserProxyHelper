import {
  compileRouting,
  createRuntime,
  fnv1a,
  parseSubscription,
  resolveConfig,
} from '@proxyhelper/core';
import { describe, expect, it } from 'vitest';
import {
  basicAuthorization,
  hostOfUrl,
  parseEntry,
  toProxyInfo,
  withProxyAuthorization,
} from './proxy-info.ts';

const none = () => undefined;
/** Keeps connections of the login u:p apart from others. */
const LOGIN_KEY = fnv1a('u\np');

describe('Firefox PAC to ProxyInfo conversion', () => {
  it('parses supported PAC entries', () => {
    expect(parseEntry('DIRECT')).toEqual({ type: 'direct' });
    expect(parseEntry('PROXY 1.2.3.4:8080')).toEqual({ type: 'http', host: '1.2.3.4', port: 8080 });
    expect(parseEntry(' HTTPS proxy.example:443 ')).toEqual({
      type: 'https',
      host: 'proxy.example',
      port: 443,
    });
    expect(parseEntry('SOCKS5 [2001:db8::1]:1080')).toEqual({
      type: 'socks',
      host: '2001:db8::1',
      port: 1080,
    });
    expect(parseEntry('QUIC a:1')).toBeNull();
  });

  it('preserves failover order and includes credentials and remote DNS for SOCKS5', () => {
    const credentials = (host: string, port: number) =>
      host === 's.example' && port === 1080 ? { username: 'u', password: 'p' } : undefined;
    expect(toProxyInfo('SOCKS5 S.example:1080; PROXY h:80; DIRECT', credentials)).toEqual([
      {
        type: 'socks',
        host: 'S.example',
        port: 1080,
        proxyDNS: true,
        username: 'u',
        password: 'p',
        connectionIsolationKey: LOGIN_KEY,
      },
      { type: 'http', host: 'h', port: 80 },
      { type: 'direct' },
    ]);
    expect(toProxyInfo('garbage', none)).toEqual([{ type: 'direct' }]);
  });

  it("shares Chromium's routing runtime and selects the same exit for each rule", () => {
    const config = parseSubscription(`
proxies:
  - { name: S, type: socks5, server: 10.0.0.1, port: 1080, username: u, password: p }
  - { name: H, type: http, server: 10.0.0.2, port: 8080, tls: true }
rules:
  - DOMAIN-SUFFIX,a.example,S
  - DOMAIN-SUFFIX,b.example,H
  - DOMAIN-SUFFIX,blocked.example,REJECT
  - MATCH,DIRECT
`).value.config!;
    const effective = resolveConfig({ config, platform: 'firefox' }).value;
    expect(effective.proxies.get('S')?.usable).toBe(true);
    const { table } = compileRouting({
      config: effective,
      mode: 'rule',
      state: { selected: {}, health: {} },
      ruleSets: {},
    });
    const runtime = createRuntime();
    const route = (url: string) =>
      // Only node S has credentials.
      toProxyInfo(runtime.route(table, url, hostOfUrl(url)), (host, port) =>
        host === '10.0.0.1' && port === 1080 ? { username: 'u', password: 'p' } : undefined,
      );
    expect(route('https://www.a.example/path?q=1')).toEqual([
      {
        type: 'socks',
        host: '10.0.0.1',
        port: 1080,
        proxyDNS: true,
        username: 'u',
        password: 'p',
        connectionIsolationKey: LOGIN_KEY,
      },
    ]);
    expect(route('http://b.example/')).toEqual([{ type: 'https', host: '10.0.0.2', port: 8080 }]);
    expect(route('http://www.blocked.example/')).toEqual([
      { type: 'http', host: '127.0.0.1', port: 9 },
    ]);
    expect(route('http://other.example/')).toEqual([{ type: 'direct' }]);
    expect(hostOfUrl('http://[::1]:80/')).toBe('::1');
  });
});

describe('Firefox proxy authentication at connection time (ADR-023)', () => {
  it('encodes the Basic authentication header in UTF-8', () => {
    // Example from MDN.
    expect(basicAuthorization('username', 'password')).toBe('Basic dXNlcm5hbWU6cGFzc3dvcmQ=');
    // Encode non-ASCII text in UTF-8 before base64, as Chromium and mihomo do.
    expect(basicAuthorization('用户', 'pässword')).toBe(
      `Basic ${Buffer.from('用户:pässword', 'utf8').toString('base64')}`,
    );
  });

  it('sends credentials only to the proxy they belong to', () => {
    const credentials = (host: string, port: number) =>
      host === 'h.example' && port === 80 ? { username: 'u', password: 'p' } : undefined;
    const accept = { name: 'Accept', value: '*/*' };
    const own = { name: 'Proxy-Authorization', value: basicAuthorization('u', 'p') };
    const to = (proxy: Parameters<typeof withProxyAuthorization>[1], headers = [accept]) =>
      withProxyAuthorization(headers, proxy, credentials);
    expect(to({ type: 'http', host: 'H.example', port: 80 })).toEqual([accept, own]);
    // A repeated request can still carry the header of the previous proxy.
    const stale = [accept, { name: 'proxy-authorization', value: 'Basic other' }];
    expect(to({ type: 'http', host: 'h.example', port: 80 }, stale)).toEqual([accept, own]);
    expect(to({ type: 'http', host: 'next.example', port: 80 }, stale)).toEqual([accept]);
    expect(to({ type: 'socks', host: 'h.example', port: 80 }, stale)).toEqual([accept]);
    expect(to({ type: 'direct', host: '', port: 0 }, stale)).toEqual([accept]);
    expect(to(null, stale)).toEqual([accept]);
    // Leave other requests alone, so other header changes stay in place.
    expect(to({ type: 'http', host: 'next.example', port: 80 })).toBeUndefined();
    expect(to(null)).toBeUndefined();
  });

  it('adds Proxy-Authorization only for HTTP and HTTPS proxies with credentials', () => {
    const credentials = (host: string, port: number) =>
      host === 'h.example' && port === 443 ? { username: 'u', password: 'p' } : undefined;
    expect(toProxyInfo('HTTPS H.example:443; PROXY other:80; DIRECT', credentials)).toEqual([
      {
        type: 'https',
        host: 'H.example',
        port: 443,
        proxyAuthorizationHeader: basicAuthorization('u', 'p'),
        connectionIsolationKey: LOGIN_KEY,
      },
      { type: 'http', host: 'other', port: 80 },
      { type: 'direct' },
    ]);
  });

  it('keeps connections of different logins apart', () => {
    const key = (password: string) =>
      toProxyInfo('PROXY h:80', () => ({ username: 'u', password }))[0]!.connectionIsolationKey;
    expect(key('a')).toBe(key('a'));
    expect(key('a')).not.toBe(key('b'));
  });
});
