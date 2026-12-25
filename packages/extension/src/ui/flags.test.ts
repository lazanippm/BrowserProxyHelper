import { describe, expect, it } from 'vitest';
import { flagEmoji, splitFlag } from './flags.ts';

const JP = flagEmoji('JP');
const HK = flagEmoji('HK');

describe('flagEmoji', () => {
  it('converts two letters in either case to regional indicators and returns an empty string for other input', () => {
    expect(JP).toBe('\u{1F1EF}\u{1F1F5}');
    expect(flagEmoji('jp')).toBe(JP);
    expect(flagEmoji('JPN')).toBe('');
    expect(flagEmoji('')).toBe('');
  });
});

describe('splitFlag', () => {
  it('separates a leading flag from the name', () => {
    expect(splitFlag(`${HK} 香港 01`, 'HK')).toEqual({ flag: HK, label: '香港 01' });
    expect(splitFlag(`${HK}香港`)).toEqual({ flag: HK, label: '香港' });
  });

  it('recognizes black flag tag sequences such as the flag of England', () => {
    const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(splitFlag(`${england} London`)).toEqual({ flag: england, label: 'London' });
  });

  it('adds a flag when the name lacks one and the region is known', () => {
    expect(splitFlag('日本 东京 02', 'JP')).toEqual({ flag: JP, label: '日本 东京 02' });
    expect(splitFlag('unknown-node')).toEqual({ flag: null, label: 'unknown-node' });
  });

  it('preserves a flag in the middle of a name and leaves a flag-only name intact', () => {
    expect(splitFlag(`香港 ${HK} 01`, 'HK')).toEqual({ flag: null, label: `香港 ${HK} 01` });
    expect(splitFlag(JP, 'JP')).toEqual({ flag: null, label: JP });
  });
});
