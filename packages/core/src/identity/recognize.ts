/**
 * Identify a region and city from a proxy or group name (ARCHITECTURE §10.1, step 2).
 *
 * Apply these rules in order.
 * 1. Prefer flag emoji, which are common in subscription names.
 * 2. Otherwise use the earliest Chinese or English name, uppercase code or city. For routes with arrows, examine the exit side.
 * 3. Try mainland China last because relay names often include the entry city.
 * 4. If a city matches the chosen region, use its time zone (e.g. America/New_York).
 */
import { FLAG_ALIASES, REGIONS, regionByCode, type Region } from './regions.ts';

export interface RegionMatch {
  /** ISO 3166-1 alpha-2 code. */
  country: string;
  timezone: string;
  locales: string[];
  /** Matching flag, name or abbreviation, such as 🇯🇵, Tokyo or JP. */
  keyword: string;
}

interface Pattern {
  regex: RegExp;
  length: number;
  region: Region;
  /** City time zone, or null for a region name. */
  cityZone: string | null;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildPatterns(): Pattern[] {
  const out: Pattern[] = [];
  const add = (
    region: Region,
    cityZone: string | null,
    source: string,
    flags: string,
    length: number,
  ) => out.push({ regex: new RegExp(source, flags), length, region, cityZone });
  for (const region of REGIONS) {
    const sets = [
      { zone: null as string | null, zh: region.zh, en: region.en, codes: region.codes },
    ];
    for (const city of region.cities ?? []) {
      sets.push({
        zone: city.timezone,
        zh: city.zh ?? [],
        en: city.en ?? [],
        codes: city.codes ?? [],
      });
    }
    for (const set of sets) {
      for (const name of set.zh) add(region, set.zone, escape(name), 'g', name.length);
      // Match English words case-insensitively, allowing trailing digits as in HongKong01.
      for (const name of set.en) {
        add(region, set.zone, `(?<![A-Za-z])${escape(name)}(?![a-z])`, 'gi', name.length);
      }
      // Reject codes touching letters or preceded by a digit to avoid matching GB in 100GB.
      for (const code of set.codes) {
        add(region, set.zone, `(?<![A-Za-z0-9])${escape(code)}(?![A-Za-z])`, 'g', code.length);
      }
    }
  }
  // Try longer names first to avoid matching the Chinese name for India inside Indonesia.
  return out.sort((a, b) => b.length - a.length);
}

let patterns: Pattern[] | null = null;

const REGIONAL_A = 0x1f1e6;
const REGIONAL_Z = 0x1f1ff;

/** Flag emoji (pairs of regional indicators) in source order. */
export function flagsIn(text: string): Array<{ code: string; emoji: string }> {
  const out: Array<{ code: string; emoji: string }> = [];
  const points = [...text].map((c) => c.codePointAt(0)!);
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (a >= REGIONAL_A && a <= REGIONAL_Z && b >= REGIONAL_A && b <= REGIONAL_Z) {
      out.push({
        code: String.fromCharCode(65 + a - REGIONAL_A, 65 + b - REGIONAL_A),
        emoji: String.fromCodePoint(a, b),
      });
      i++;
    }
  }
  return out;
}

/** The exit side of an arrow, or the full name when no arrow is present. */
const ARROW = /→|->|=>|➡|⇒|⟶/g;
function exitSide(text: string): string {
  const parts = text.split(ARROW);
  return parts.length > 1 ? parts[parts.length - 1]! : text;
}

interface Hit {
  index: number;
  pattern: Pattern;
  keyword: string;
}

function hitsIn(text: string): Hit[] {
  patterns ??= buildPatterns();
  const taken: boolean[] = [];
  const hits: Hit[] = [];
  for (const pattern of patterns) {
    pattern.regex.lastIndex = 0;
    for (const match of text.matchAll(pattern.regex)) {
      const start = match.index;
      const end = start + match[0].length;
      let free = true;
      for (let i = start; i < end; i++) if (taken[i]) free = false;
      if (!free) continue;
      for (let i = start; i < end; i++) taken[i] = true;
      hits.push({ index: start, pattern, keyword: match[0] });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

function result(region: Region, keyword: string, hits: Hit[]): RegionMatch {
  // Use the city only if it belongs to the chosen region.
  const city = hits.find((h) => h.pattern.region === region && h.pattern.cityZone !== null);
  return {
    country: region.code,
    timezone: city?.pattern.cityZone ?? region.timezone,
    locales: [...region.locales],
    keyword,
  };
}

/** Identify the region in a name, or return null when no region matches. */
export function recognizeRegion(name: string): RegionMatch | null {
  const text = exitSide(name);
  const hits = hitsIn(text);

  for (const flag of flagsIn(text)) {
    const region = regionByCode(FLAG_ALIASES[flag.code] ?? flag.code);
    if (region) return result(region, flag.emoji, hits);
  }

  const preferred = hits.find((h) => h.pattern.region.code !== 'CN') ?? hits[0];
  if (!preferred) return null;
  return result(preferred.pattern.region, preferred.keyword, hits);
}
