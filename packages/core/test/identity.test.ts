import { describe, expect, it } from 'vitest';
import {
  acceptLanguage,
  INJECT_LANGUAGES,
  parseLocaleList,
  recognizeRegion,
  REGIONS,
  resolveIdentity,
  TIME_ZONE_ALIASES,
} from '../src/index.ts';

/** Build a flag from a region code instead of embedding the emoji. */
const flag = (code: string) =>
  String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

describe('recognizeRegion', () => {
  const cases: Array<[string, string | null, string?]> = [
    [`${flag('JP')} 日本 01`, 'JP', 'Asia/Tokyo'],
    ['香港 IPLC 02', 'HK', 'Asia/Hong_Kong'],
    ['HK-01', 'HK'],
    ['HongKong02', 'HK'],
    ['美国 洛杉矶 01', 'US', 'America/Los_Angeles'],
    ['美国 纽约', 'US', 'America/New_York'],
    ['US Dallas 3', 'US', 'America/Chicago'],
    ['美国 CN2 GIA', 'US'],
    ['Japan Tokyo 03', 'JP', 'Asia/Tokyo'],
    ['上海 → 东京', 'JP'],
    ['香港 -> 日本 中转', 'JP'],
    ['印度尼西亚 雅加达', 'ID', 'Asia/Jakarta'],
    ['白俄罗斯 01', 'BY'],
    ['英国 伦敦', 'GB', 'Europe/London'],
    ['UK-London', 'GB'],
    ['Canada Vancouver', 'CA', 'America/Vancouver'],
    ['澳洲 珀斯', 'AU', 'Australia/Perth'],
    ['Singapore 01', 'SG'],
    ['中国 回国 01', 'CN'],
    [`${flag('US')} 日本线路`, 'US'],
    [`${flag('UM')} test`, 'US'],
    ['剩余流量：100GB', null],
    ['USDT 节点', null],
    ['自动选择', null],
  ];
  for (const [name, country, timezone] of cases) {
    it(name, () => {
      const match = recognizeRegion(name);
      expect(match?.country ?? null).toBe(country);
      if (timezone) expect(match?.timezone).toBe(timezone);
    });
  }

  it('returns the matched keyword', () => {
    expect(recognizeRegion(`${flag('KR')} Seoul`)?.keyword).toBe(flag('KR'));
    expect(recognizeRegion('Seoul 02')?.keyword).toBe('Seoul');
  });
});

describe('resolveIdentity', () => {
  it('checks the exit proxy name first, then group names from innermost to outermost', () => {
    expect(
      resolveIdentity({ mode: 'auto', via: ['节点选择', `${flag('JP')} 日本 01`] }),
    ).toMatchObject({
      source: 'name',
      exit: `${flag('JP')} 日本 01`,
      country: 'JP',
      timezone: 'Asia/Tokyo',
      locales: ['ja-JP', 'ja'],
    });
    expect(
      resolveIdentity({ mode: 'auto', via: [`${flag('US')} 美国组`, 'node-01'] }),
    ).toMatchObject({
      source: 'name',
      country: 'US',
    });
  });

  it('leaves identity unchanged for direct, rejected and empty routes', () => {
    expect(resolveIdentity({ mode: 'auto', via: [] })).toEqual({
      source: 'none',
      exit: null,
      reason: 'direct',
    });
    expect(resolveIdentity({ mode: 'auto', via: ['PROXY', 'DIRECT'] })).toMatchObject({
      source: 'none',
      reason: 'direct',
    });
    expect(resolveIdentity({ mode: 'auto', via: ['REJECT'] })).toMatchObject({ reason: 'direct' });
  });

  it('prioritizes explicit bindings and checks proxy bindings before group bindings', () => {
    const bindings = [
      { match: '(?i)^tokyo', country: 'JP' },
      { name: 'node-01', timezone: 'America/Chicago', locale: 'en-US, en' },
      { name: '美国组', country: 'US' },
    ];
    expect(resolveIdentity({ mode: 'auto', via: ['G', 'tokyo-1'], bindings })).toMatchObject({
      source: 'binding',
      country: 'JP',
      timezone: 'Asia/Tokyo',
      basis: 'match: (?i)^tokyo',
    });
    expect(resolveIdentity({ mode: 'auto', via: ['美国组', 'node-01'], bindings })).toEqual({
      source: 'binding',
      exit: 'node-01',
      timezone: 'America/Chicago',
      locales: ['en-US', 'en'],
      basis: 'name: node-01',
    });
  });

  it('falls back to exit IP lookup and then to the default', () => {
    expect(
      resolveIdentity({
        mode: 'auto',
        via: ['G', 'x'],
        lookup: { country: 'DE', timezone: 'Europe/Berlin' },
      }),
    ).toMatchObject({
      source: 'lookup',
      country: 'DE',
      timezone: 'Europe/Berlin',
      locales: ['de-DE', 'de'],
    });
    expect(
      resolveIdentity({
        mode: 'auto',
        via: ['G', 'x'],
        fallback: { timezone: 'UTC', locales: ['en-US'] },
      }),
    ).toMatchObject({ source: 'fallback', timezone: 'UTC', locales: ['en-US'] });
    expect(resolveIdentity({ mode: 'auto', via: ['G', 'x'] })).toMatchObject({
      source: 'none',
      reason: 'unrecognized',
    });
  });

  it('uses a fixed identity', () => {
    expect(resolveIdentity({ mode: 'fixed', via: [], fallback: { country: 'FR' } })).toMatchObject({
      source: 'fixed',
      timezone: 'Europe/Paris',
      locales: ['fr-FR', 'fr'],
    });
    expect(resolveIdentity({ mode: 'fixed', via: [], fallback: null })).toMatchObject({
      source: 'none',
      reason: 'empty',
    });
  });

  it('parses Accept-Language and locale lists', () => {
    expect(acceptLanguage(['ja-JP', 'ja', 'en'])).toBe('ja-JP,ja;q=0.9,en;q=0.8');
    expect(acceptLanguage(['en-US'])).toBe('en-US');
    expect(parseLocaleList(' en-US, en ;fr ')).toEqual(['en-US', 'en', 'fr']);
  });
});

describe('Region data', () => {
  it('uses valid time zones and canonical language tags with generated value files', () => {
    const languages = new Set(INJECT_LANGUAGES);
    for (const region of REGIONS) {
      const zones = [region.timezone, ...(region.cities ?? []).map((c) => c.timezone)];
      for (const timeZone of zones)
        expect(() => new Intl.DateTimeFormat('en', { timeZone })).not.toThrow();
      for (const tag of region.locales) {
        expect(Intl.getCanonicalLocales(tag)[0]).toBe(tag);
        expect(languages.has(tag)).toBe(true);
      }
    }
    for (const tag of INJECT_LANGUAGES) expect(Intl.getCanonicalLocales(tag)[0]).toBe(tag);
  });

  it('keeps region codes unique', () => {
    const seen = new Map<string, string>();
    for (const region of REGIONS) {
      for (const code of [region.code, ...region.codes]) {
        expect(
          seen.get(code) ?? region.code,
          `${code} belongs to both ${seen.get(code)} and ${region.code}`,
        ).toBe(region.code);
        seen.set(code, region.code);
      }
    }
  });

  it('recognizes both names of each time zone alias', () => {
    for (const [cldr, iana] of TIME_ZONE_ALIASES) {
      expect(() => new Intl.DateTimeFormat('en', { timeZone: cldr })).not.toThrow();
      expect(() => new Intl.DateTimeFormat('en', { timeZone: iana })).not.toThrow();
    }
  });
});
