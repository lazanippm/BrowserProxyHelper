/** Binary rule sets. Mihomo 1.19.36 wrote the fixtures with `convert-ruleset`. */
import { readFileSync } from 'node:fs';
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseRuleSetMrs } from '../src/index.ts';
import { decompressZstd, ZstdError } from '../src/util/zstd.ts';

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

describe('Zstandard', () => {
  /** Repeatable pseudorandom numbers below a limit. */
  const numbers = (seed: number) => (limit: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % limit;
  };
  const next = numbers(7);
  const words = ['alpha', 'beta.example', '.com', '\n', 'x', '0123456789', 'a longer phrase'];
  const text = (length: number) => {
    let out = '';
    while (out.length < length) out += words[next(words.length)];
    return Buffer.from(out);
  };
  const samples: Array<[string, Buffer]> = [
    ['nothing', Buffer.alloc(0)],
    ['one byte', Buffer.from('a')],
    ['one repeated byte', Buffer.alloc(300_000, 7)],
    ['noise', Buffer.from(Array.from({ length: 5000 }, () => next(256)))],
    ['uneven noise', Buffer.from(Array.from({ length: 90_000 }, () => next(1 + next(60))))],
    ['short text', text(400)],
    ['text over several blocks', text(400_000)],
    ['numbered lines', Buffer.from(Array.from({ length: 9000 }, (_, i) => `h${i}.test`).join())],
  ];

  it.each(samples)('restores %s at every kind of compression level', (_name, source) => {
    for (const level of [-5, 1, 3, 9, 19]) {
      for (const flag of [0, 1]) {
        const packed = zstdCompressSync(source, {
          params: {
            [constants.ZSTD_c_compressionLevel]: level,
            [constants.ZSTD_c_checksumFlag]: flag,
            [constants.ZSTD_c_contentSizeFlag]: flag,
          },
        });
        const restored = decompressZstd(new Uint8Array(packed), 1 << 20);
        expect(Buffer.compare(restored, source)).toBe(0);
      }
    }
  });

  it('reads several frames and stops at damage or too much content', () => {
    const packed = zstdCompressSync(text(3000));
    const both = decompressZstd(new Uint8Array(Buffer.concat([packed, packed])), 1 << 20);
    expect(Buffer.compare(both.subarray(0, both.length / 2), both.subarray(both.length / 2))).toBe(
      0,
    );
    const bomb = new Uint8Array(zstdCompressSync(Buffer.alloc(5_000_000)));
    expect(() => decompressZstd(bomb, 1_000_000)).toThrow(ZstdError);
    expect(() => decompressZstd(new Uint8Array(packed.subarray(0, 200)), 1 << 20)).toThrow(
      ZstdError,
    );
    expect(() => decompressZstd(new TextEncoder().encode('payload: []'), 1 << 20)).toThrow(
      ZstdError,
    );
  });
});

describe('Rule sets in the mrs format', () => {
  it('rejects incomplete checksums, skippable frames and mismatched declared content sizes', () => {
    const source = zstdDecompressSync(fixture('domains.mrs'));
    const frame = zstdCompressSync(source, { params: { [constants.ZSTD_c_checksumFlag]: 1 } });
    expect(parseRuleSetMrs(frame, 'domain').value.entries).toHaveLength(8);
    for (let cut = 1; cut <= 4; cut++) {
      expect(parseRuleSetMrs(frame.subarray(0, -cut), 'domain').diagnostics[0]?.code).toBe(
        'rule-set.mrs-invalid',
      );
    }
    const extra = Buffer.from([0x50, 0x2a, 0x4d, 0x18, 2, 0, 0, 0, 1]);
    expect(() => decompressZstd(Buffer.concat([frame, extra]), 1 << 20)).toThrow(ZstdError);
    const wrongSize = Buffer.from(frame);
    wrongSize[5] = wrongSize[5]! + 1;
    expect(() => decompressZstd(wrongSize, 1 << 20)).toThrow(ZstdError);
  });

  it('lists the domains with their wildcards', () => {
    const { value, diagnostics } = parseRuleSetMrs(fixture('domains.mrs'), 'domain');
    expect(diagnostics).toEqual([]);
    expect(value.entries.sort()).toEqual([
      '*.one.example.net',
      '+.example.com',
      '+.shop.test',
      '.sub.example.net',
      'a.*.mid.example.net',
      'long-label-name.with.many.parts.example.test',
      'plain.example.org',
      'xn--fiqs8s.test',
    ]);
  });

  it('writes address ranges as networks', () => {
    const { value, diagnostics } = parseRuleSetMrs(fixture('ranges.mrs'), 'ipcidr');
    expect(diagnostics).toEqual([]);
    expect(value.entries).toEqual([
      '0.0.0.0/32',
      '10.0.0.0/8',
      '192.0.2.7/32',
      '198.51.100.0/25',
      '198.51.100.128/26',
      '203.0.113.4/30',
      '203.0.113.8/31',
      '255.255.255.255/32',
      '2001:db8:0:0:0:0:0:0/32',
      '2001:db9:0:0:0:0:0:1/128',
    ]);
  });

  it('explains files that do not fit', () => {
    const code = (data: Uint8Array, behavior: 'domain' | 'ipcidr' | 'classical') => {
      const { value, diagnostics } = parseRuleSetMrs(data, behavior);
      expect(value.entries).toEqual([]);
      return diagnostics.map((d) => d.code);
    };
    expect(code(fixture('ranges.mrs'), 'domain')).toEqual(['rule-set.mrs-behavior']);
    expect(code(fixture('domains.mrs'), 'classical')).toEqual(['rule-set.mrs-behavior']);
    expect(code(new TextEncoder().encode('<html>'), 'domain')).toEqual(['rule-set.mrs-invalid']);
    expect(code(new Uint8Array(zstdCompressSync('MRS\u0002')), 'domain')).toEqual([
      'rule-set.mrs-invalid',
    ]);
  });
});
