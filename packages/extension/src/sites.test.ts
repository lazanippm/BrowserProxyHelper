import { describe, expect, it } from 'vitest';
import { bypassEntry, siteHost } from './sites.ts';

describe('siteHost', () => {
  it.each([
    ['example.com', 'example.com'],
    [' Example.COM. ', 'example.com'],
    ['https://www.example.com/login?next=/a#b', 'www.example.com'],
    ['www.example.com/login', 'www.example.com'],
    ['user:secret@example.com:8443', 'example.com'],
    ['*.example.com', 'example.com'],
    ['+.example.com', 'example.com'],
    ['.example.com', 'example.com'],
    ['b\u00fccher.example', 'xn--bcher-kva.example'],
    ['localhost:3000', 'localhost'],
    ['192.0.2.7', '192.0.2.7'],
  ])('reads %s as %s', (text, host) => {
    expect(siteHost(text)).toBe(host);
  });

  it.each(['', 'two words', 'a..b', 'mid*dle.example', '10.0.0.0/8', '[::1]', 'https://'])(
    'rejects %j',
    (text) => {
      expect(siteHost(text)).toBeNull();
    },
  );
});

describe('bypassEntry', () => {
  it.each([
    ['example.com', 'example.com'],
    ['*.Example.com', '*.example.com'],
    ['10.0.0.0/8', '10.0.0.0/8'],
    ['fd00::/8', 'fd00::/8'],
    ['<local>', '<local>'],
    ['https://intranet.example/start', 'intranet.example'],
  ])('reads %s as %s', (text, entry) => {
    expect(bypassEntry(text)).toBe(entry);
  });

  it.each(['two words', 'mid*dle.example', 'https://*.example.com/', '10.0.0.0/99'])(
    'rejects %j',
    (text) => {
      expect(bypassEntry(text)).toBeNull();
    },
  );
});
