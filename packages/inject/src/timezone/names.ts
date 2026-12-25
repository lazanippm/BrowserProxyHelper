/**
 * Compute the time zone name in parentheses in `Date.prototype.toString`.
 *
 * V8 uses DateCache::LocalTimezone and ICU TimeZone::getDisplayName. It chooses the current long name
 * for the zone and daylight saving status, even when formatting a historical instant.
 * For New York in 1800 this gives “Eastern Standard Time”, while Intl gives “GMT-04:56:02”.
 * If no name is available, V8 formats the current standard offset as GMT, e.g. “GMT+03:00” for Jordan even for past dates.
 * Before checking DST, V8 maps instants before 1970 or beyond its 2038 limit to an equivalent year (EquivalentTime).
 *
 * Follow that model using Intl names in the effective default language.
 * - Detect DST from English names ending in “Daylight Time” or “Summer Time”, including the special case
 *   of “Irish Standard Time” in Dublin. Otherwise check whether the offset exceeds the minimum in both adjacent years.
 * - Sample the past year for current names. Fall back to earlier years with the same offset (Casablanca), then GMT.
 * - For zones that no longer observe DST, search their history or related zones for a daylight name.
 *
 * Only the parenthesized name is inferred. Offsets, local times and parsing use the exact instant and are tested against native behavior.
 * See docs/COMPAT.md for historical differences where Intl cannot expose all ICU naming information.
 */
import {
  createDateTimeFormat,
  exec,
  floor,
  formatToParts,
  min,
  objectCreate,
  supportedValuesOf,
} from '../natives.ts';
import { daysFromCivil, fieldsOf, MS_PER_DAY, MS_PER_HOUR } from './calendar.ts';
import { isValidTimeZone, offsetAt } from './math.ts';

/** A 15-day sampling interval captures every period longer than 15 days, including Ramadan in Casablanca. */
const GRID = 15 * MS_PER_DAY;
/** About 25 samples per year. */
const WINDOW = 25;
const YEAR = 365 * MS_PER_DAY;

type Dict<T> = Record<string, T | undefined>;
const MAX_CACHED = 20_000;
let lowCache = objectCreate(null) as Dict<number>;
let cached = 0;

const HALF_DAY = 12 * MS_PER_HOUR;

/** Normalize offsets to within 12 hours of reference to handle date line changes such as Samoa moving from −10 to +14 in 2011. */
function aligned(offset: number, reference: number): number {
  if (offset - reference > HALF_DAY) return offset - 2 * HALF_DAY;
  if (offset - reference <= -HALF_DAY) return offset + 2 * HALF_DAY;
  return offset;
}

/** Cached minimum offset over grid points in [from, to], normalized to reference. */
function lowest(timeZone: string, from: number, to: number, reference: number): number {
  const key = `${timeZone}|${from}|${to}|${reference}`;
  let value = lowCache[key];
  if (value === undefined) {
    value = Infinity;
    for (let k = from; k <= to; k++)
      value = min(value, aligned(offsetAt(timeZone, k * GRID), reference));
    if (++cached > MAX_CACHED) {
      lowCache = objectCreate(null) as Dict<number>;
      cached = 0;
    }
    lowCache[key] = value;
  }
  return value;
}

/**
 * Infer DST when the offset exceeds the minimum in both the preceding and following years. This detects temporary increases
 * and excludes permanent changes such as London ending year-round DST in 1971 and Lord Howe adopting +10:30 in 1981.
 */
export function isDaylightByOffset(timeZone: string, t: number): boolean {
  const k = floor(t / GRID);
  const offset = offsetAt(timeZone, t);
  return (
    offset > lowest(timeZone, k - WINDOW, k, offset) &&
    offset > lowest(timeZone, k + 1, k + 1 + WINDOW, offset)
  );
}

/** V8 kMaxEpochTimeInMs (2038-01-19). */
const MAX_EPOCH_TIME = 2_147_483_647 * 1000;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * V8 DateCache::EquivalentTime maps instants outside the 1970–2038 range to the same month, day and time
 * in a year from 2008 through 2035 with matching leap status and weekday for January 1.
 */
export function equivalentTime(t: number): number {
  if (t >= 0 && t <= MAX_EPOCH_TIME) return t;
  const days = floor(t / MS_PER_DAY);
  const within = t - days * MS_PER_DAY;
  const f = fieldsOf(t);
  const weekday = (((daysFromCivil(f.year, 1, 1) + 4) % 7) + 7) % 7;
  const recent = (isLeapYear(f.year) ? 1956 : 1967) + ((weekday * 12) % 28);
  const year = 2008 + ((recent + 3 * 28 - 2008) % 28);
  return daysFromCivil(year, f.month + 1, f.day) * MS_PER_DAY + within;
}

function nameAt(formatter: Intl.DateTimeFormat, t: number): string {
  const parts = formatToParts(formatter, t);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]!.type === 'timeZoneName') return parts[i]!.value;
  }
  return '';
}

/** English CLDR daylight names. Dublin’s “Irish Standard Time” is the only exception. */
const DAYLIGHT_NAME = /(?:Daylight|Summer) Time$/;
const IRISH_SUMMER = 'Irish Standard Time';

function isDaylightName(englishName: string): boolean {
  return exec(DAYLIGHT_NAME, englishName) !== null || englishName === IRISH_SUMMER;
}

/** Years to search for names. Since 2019 Intl has returned only GMT offsets for Casablanca, while V8 still uses a name. */
const LOOKBACK_YEARS = 10;
/** Earliest year to search for historical DST names. EquivalentTime remaps older instants. */
const EARLIEST_YEAR = 1970;

interface Sample {
  at: number;
  offset: number;
}
interface Named extends Sample {
  /** Name in the display language. */
  name: string;
  english: string;
}

/** Summaries for standard and daylight time over a one-year window. */
interface Window {
  /** Latest sample for each time type, whether or not a name exists. */
  standardAt: Sample | null;
  daylightAt: Sample | null;
  /** Latest sample with a recognized name. */
  standard: Named | null;
  daylight: Named | null;
  /** English standard names in the window, used to identify zones with a shared naming system. */
  standardNames: string[];
}

interface ZoneProbe {
  /** English name at t, or null if only an offset is available. */
  english(t: number): string | null;
  isDaylight(t: number): boolean;
  window(end: number, display: Intl.DateTimeFormat | null): Window;
}

function probeZone(timeZone: string): ZoneProbe {
  const english = createDateTimeFormat('en-US', { timeZone, timeZoneName: 'long' });
  const englishOffset = createDateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  const englishName = (t: number) => {
    const name = nameAt(english, t);
    return name === nameAt(englishOffset, t) ? null : name;
  };
  const isDaylight = (t: number) => {
    const name = englishName(t);
    return name === null ? isDaylightByOffset(timeZone, t) : isDaylightName(name);
  };
  return {
    english: englishName,
    isDaylight,
    window(end, display) {
      const w: Window = {
        standardAt: null,
        daylightAt: null,
        standard: null,
        daylight: null,
        standardNames: [],
      };
      for (let k = 0; k < WINDOW; k++) {
        const at = end - k * GRID;
        const offset = offsetAt(timeZone, at);
        const name = englishName(at);
        const daylight = name === null ? isDaylightByOffset(timeZone, at) : isDaylightName(name);
        if (daylight) w.daylightAt ??= { at, offset };
        else w.standardAt ??= { at, offset };
        if (name === null) continue;
        if (!daylight) {
          let seen = false;
          for (let i = 0; i < w.standardNames.length; i++)
            if (w.standardNames[i] === name) seen = true;
          if (!seen) w.standardNames[w.standardNames.length] = name;
        }
        const named = { at, offset, english: name, name: display ? nameAt(display, at) : name };
        if (daylight) w.daylight ??= named;
        else w.standard ??= named;
      }
      return w;
    },
  };
}

/** Create a function that maps an instant to a time zone name, using now as the reference for current names. */
export function createZoneNamer(
  timeZone: string,
  locale: string,
  now: number,
): (t: number) => string {
  const display = createDateTimeFormat(locale, { timeZone, timeZoneName: 'long' });
  const displayOffset = createDateTimeFormat(locale, { timeZone, timeZoneName: 'longOffset' });
  const probe = probeZone(timeZone);

  const current = probe.window(now, display);
  let standard = current.standard;
  let daylight = current.daylight;
  const usesDaylight = current.daylightAt !== null;
  const standardOffset = current.standardAt?.offset ?? null;
  const daylightOffset = current.daylightAt?.offset ?? null;
  for (
    let y = 1;
    y <= LOOKBACK_YEARS && (standard === null || (usesDaylight && daylight === null));
    y++
  ) {
    const past = probe.window(now - y * YEAR, display);
    if (standard === null && past.standard && past.standard.offset === standardOffset)
      standard = past.standard;
    if (
      usesDaylight &&
      daylight === null &&
      past.daylight &&
      past.daylight.offset === daylightOffset
    ) {
      daylight = past.daylight;
    }
  }

  // With no name, V8 formats the current standard offset as GMT and adds daylight savings where applicable.
  const standardFallback = nameAt(displayOffset, current.standardAt?.at ?? now);
  const daylightFallback = usesDaylight
    ? nameAt(displayOffset, current.daylightAt!.at)
    : standardFallback;

  /**
   * For historical DST in a zone that no longer observes it, V8 uses the daylight name from the same naming system.
   * Examples include “Moscow Summer Time” in Moscow in 1991 and “Eastern Daylight Time” in Cancún in 2000.
   * First seek a local DST year using only the current standard name. Then try other zones using that name and observing DST.
   */
  let searched = usesDaylight;
  const historicalDaylight = (): string | null => {
    if (!searched) {
      searched = true;
      if (standard !== null)
        daylight = ownHistory(standard.english) ?? similarZone(standard.english);
    }
    return daylight?.name ?? null;
  };
  const ownHistory = (englishStandard: string): Named | null => {
    const years = fieldsOf(now).year - EARLIEST_YEAR;
    for (let y = 1; y <= years; y++) {
      const past = probe.window(now - y * YEAR, display);
      if (
        past.daylight &&
        past.standardNames.length === 1 &&
        past.standardNames[0] === englishStandard
      ) {
        return past.daylight;
      }
    }
    return null;
  };
  const similarZone = (englishStandard: string): Named | null => {
    // GMT has no shared daylight name. London and Dublin each have their own.
    if (englishStandard === 'Greenwich Mean Time') return null;
    const zones = supportedValuesOf ? supportedValuesOf('timeZone') : [];
    for (let i = 0; i < zones.length; i++) {
      const zone = zones[i]!;
      if (zone === timeZone || !isValidTimeZone(zone)) continue;
      const other = probeZone(zone);
      if (
        other.english(now) !== englishStandard &&
        other.english(now - YEAR / 2) !== englishStandard
      )
        continue;
      const w = other.window(
        now,
        createDateTimeFormat(locale, { timeZone: zone, timeZoneName: 'long' }),
      );
      if (w.daylight && w.standard?.english === englishStandard) return w.daylight;
    }
    return null;
  };

  return (t: number) => {
    const reference = equivalentTime(t);
    if (probe.isDaylight(reference)) return historicalDaylight() ?? daylightFallback;
    return standard?.name ?? standardFallback;
  };
}
