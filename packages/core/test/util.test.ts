import { describe, expect, it } from 'vitest';
import {
  decodeBase64Text,
  utf8Decode,
  expectedStatus,
  fnv1a,
  globToRegexSource,
  goRegexToJs,
  normalizeHost,
  parseCidr,
  parseDomainPattern,
  parseExpectedStatus,
  parseIPv4,
  parseIPv6,
  parsePortRanges,
  parseUri,
  registrableDomain,
} from '../src/index.ts';

describe('base64 / utf8', () => {
  it('replaces invalid UTF-8 like TextDecoder instead of failing', () => {
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    // Lead bytes, continuation bytes and the limits of both occur far more often than in random data.
    const pool = [
      0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xe6, 0xed,
    ];
    pool.push(0xef, 0xf0, 0xf3, 0xf4, 0xf5, 0xff);
    for (const a of pool)
      for (const b of pool)
        for (const c of pool)
          for (const d of pool) {
            const bytes = Uint8Array.of(a, b, c, d, 0x41);
            const text = utf8Decode(bytes);
            if (text !== decoder.decode(bytes)) expect([...bytes, text]).toEqual([]);
          }
  });

  it('decodes standard, URL-safe and unpadded Base64 with Chinese characters', () => {
    const text = '中文 vmess://abc';
    const b64 = Buffer.from(text).toString('base64');
    expect(decodeBase64Text(b64)).toBe(text);
    expect(decodeBase64Text(b64.replace(/=+$/, ''))).toBe(text);
    expect(decodeBase64Text(Buffer.from(text).toString('base64url'))).toBe(text);
    expect(decodeBase64Text('@@@')).toBeNull();
  });
  it('produces stable FNV-1a hashes that distinguish different inputs', () => {
    expect(fnv1a('abc')).toBe(fnv1a('abc'));
    expect(fnv1a('abc')).not.toBe(fnv1a('abd'));
    expect(fnv1a('')).toBe('811c9dc5');
  });
});

describe('Go to JavaScript regex conversion', () => {
  it('converts a leading (?i) to the i flag', () => {
    expect(goRegexToJs('(?i)港|hk')).toEqual({ ok: true, regex: { source: '港|hk', flags: 'i' } });
  });
  it('converts named groups from (?P<x>) to (?<x>)', () => {
    const r = goRegexToJs('(?P<num>\\d+)');
    expect(r.ok && r.regex.source).toBe('(?<num>\\d+)');
  });
  it('rejects nested quantifiers and inline flags in the middle of a pattern', () => {
    expect(goRegexToJs('(a+)+$').ok).toBe(false);
    expect(goRegexToJs('a(?i)b').ok).toBe(false);
  });
  it('matches wildcards against the whole string', () => {
    const re = new RegExp(globToRegexSource('*.goo?le.com'));
    expect(re.test('www.google.com')).toBe(true);
    expect(re.test('www.google.com.cn')).toBe(false);
  });
});

describe('IP', () => {
  it('parses IPv4 addresses and ranges', () => {
    expect(parseIPv4('1.2.3.4')).toBe(0x01020304);
    expect(parseIPv4('256.1.1.1')).toBeNull();
    expect(parseCidr('10.0.0.0/8')).toEqual({
      v: 4,
      range: { start: 0x0a000000, end: 0x0affffff },
    });
    expect(parseCidr('1.2.3.4')).toEqual({ v: 4, range: { start: 0x01020304, end: 0x01020304 } });
  });
  it('parses compressed, IPv4-embedded and bracketed IPv6 addresses', () => {
    expect(parseIPv6('::1')).toBe('0'.repeat(31) + '1');
    expect(parseIPv6('[2001:db8::1]')).toBe('20010db8' + '0'.repeat(23) + '1');
    expect(parseIPv6('::ffff:1.2.3.4')).toBe('00000000000000000000ffff01020304');
    expect(parseIPv6('1:2:3:4:5:6:7:8:9')).toBeNull();
    expect(parseIPv6('1.2.3.4')).toBeNull();
  });
  it('computes IPv6 CIDR ranges one nibble at a time', () => {
    const r = parseCidr('2001:db8::/33');
    expect(r?.v).toBe(6);
    if (r?.v === 6) {
      expect(r.range.start).toBe('20010db8' + '0'.repeat(24));
      expect(r.range.end).toBe('20010db87' + 'f'.repeat(23));
    }
  });
});

describe('Ports and status codes', () => {
  it('parses port ranges', () => {
    expect(parsePortRanges('114-514/810-1919,65530')).toEqual([
      [114, 514],
      [810, 1919],
      [65530, 65530],
    ]);
    expect(parsePortRanges('99999')).toBeNull();
  });
  it('expected-status', () => {
    expect(parseExpectedStatus('204')?.(204)).toBe(true);
    expect(parseExpectedStatus('200/302')?.(302)).toBe(true);
    expect(parseExpectedStatus('400-503')?.(404)).toBe(true);
    expect(parseExpectedStatus(undefined)?.(500)).toBe(true);
  });
  it('does not take a refusal by the proxy for an answer from the test site', () => {
    const accepts = (url: string, status: number, configured?: string) =>
      expectedStatus(url, configured)(status);
    expect(accepts('http://cp.example/generate_204', 204)).toBe(true);
    expect(accepts('http://cp.example/generate_204?x=1', 403)).toBe(false);
    expect(accepts('https://cp.example/generate_204', 302)).toBe(false);
    expect(accepts('http://cp.example/generate_204', 200, '*')).toBe(true);
    expect(accepts('http://cp.example/generate_204', 200, '200/204')).toBe(true);
    expect(accepts('http://site.example/?next=/generate_204', 200)).toBe(true);
    expect(accepts('http://site.example/', 407)).toBe(false);
  });
});

describe('Domains', () => {
  it('normalizes hosts and finds registrable domains', () => {
    expect(normalizeHost('WWW.Example.COM.')).toBe('www.example.com');
    expect(registrableDomain('a.b.bbc.co.uk')).toBe('bbc.co.uk');
    expect(registrableDomain('192.168.1.1')).toBe('192.168.1.1');
  });
  it('matches Clash domain wildcards', () => {
    expect(parseDomainPattern('+.a.com')).toEqual({ kind: 'suffix', value: 'a.com' });
    expect(parseDomainPattern('.a.com')).toEqual({ kind: 'subdomain', value: 'a.com' });
    expect(parseDomainPattern('*.a.com')).toEqual({ kind: 'one-level', value: 'a.com' });
    expect(parseDomainPattern('*')).toEqual({ kind: 'plain-host' });
    expect(parseDomainPattern('a.com')).toEqual({ kind: 'exact', value: 'a.com' });
    const p = parseDomainPattern('*.*.microsoft.com');
    expect(p?.kind).toBe('regex');
    if (p?.kind === 'regex') {
      expect(new RegExp(p.source).test('a.b.microsoft.com')).toBe(true);
      expect(new RegExp(p.source).test('b.microsoft.com')).toBe(false);
    }
  });
});

describe('URI', () => {
  it('parses userinfo, IPv6, query and fragment', () => {
    const u = parseUri('https://user:p%40ss@[2001:db8::1]:8443/path?a=1&b=x+y#%E9%A6%99%E6%B8%AF');
    expect(u).toMatchObject({
      scheme: 'https',
      userinfo: 'user:p%40ss',
      host: '2001:db8::1',
      port: 8443,
      query: { a: '1', b: 'x y' },
      fragment: '香港',
    });
    expect(parseUri('http://a.com:99999')).toBeNull();
  });
});
