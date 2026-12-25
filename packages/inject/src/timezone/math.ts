/**
 * Time zone arithmetic (ARCHITECTURE §10.4, ADR-010). Avoid the DST errors in Spoof Timezone
 * by evaluating the offset for each instant instead of reusing the startup offset.
 */
import {
  createDateTimeFormat,
  floor,
  formatToParts,
  isFinite,
  max,
  min,
  objectCreate,
} from '../natives.ts';
import {
  daysFromCivil,
  MAX_TIME,
  MS_PER_DAY,
  MS_PER_HOUR,
  MS_PER_MINUTE,
  MS_PER_SECOND,
} from './calendar.ts';

type Dict<T> = Record<string, T | undefined>;

const formatters: Dict<Intl.DateTimeFormat> = objectCreate(null) as Dict<Intl.DateTimeFormat>;

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters[timeZone];
  if (!formatter) {
    formatter = createDateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters[timeZone] = formatter;
  }
  return formatter;
}

/** Whether the engine supports this time zone. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Wall time in timeZone at a valid, whole-second instant t. */
function wallAt(timeZone: string, t: number): number {
  const parts = formatToParts(formatterFor(timeZone), t);
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let bc = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    switch (part.type) {
      case 'year':
        year = +part.value;
        break;
      case 'month':
        month = +part.value;
        break;
      case 'day':
        day = +part.value;
        break;
      case 'hour':
        hour = +part.value;
        break;
      case 'minute':
        minute = +part.value;
        break;
      case 'second':
        second = +part.value;
        break;
      case 'era':
        bc = part.value === 'BC';
        break;
    }
  }
  // Year n BCE corresponds to astronomical year 1 − n.
  return (
    daysFromCivil(bc ? 1 - year : year, month, day) * MS_PER_DAY +
    hour * MS_PER_HOUR +
    minute * MS_PER_MINUTE +
    second * MS_PER_SECOND
  );
}

/** Compute the offset directly, preserving local mean time offsets to the second. */
function computeOffset(timeZone: string, t: number): number {
  const clamped = max(-MAX_TIME, min(MAX_TIME, t));
  const seconds = floor(clamped / MS_PER_SECOND) * MS_PER_SECOND;
  return wallAt(timeZone, seconds) - seconds;
}

/**
 * Cache each hour only if the offsets at its endpoints match. Mark transition hours with null and compute each offset on demand.
 * Use a dictionary without a prototype to avoid calling Map methods the page can override.
 */
const MAX_BUCKETS = 50_000;
let buckets: Dict<Dict<number | null>> = objectCreate(null) as Dict<Dict<number | null>>;
let bucketCount = 0;

/** UTC offset in milliseconds at instant t in timeZone, positive east of Greenwich and negative west. */
export function offsetAt(timeZone: string, t: number): number {
  if (!isFinite(t)) return NaN;
  let cache = buckets[timeZone];
  if (!cache) {
    cache = objectCreate(null) as Dict<number | null>;
    buckets[timeZone] = cache;
  }
  const bucket = floor(t / MS_PER_HOUR);
  const cached = cache[bucket];
  if (typeof cached === 'number') return cached;
  if (cached === null) return computeOffset(timeZone, t);

  const start = bucket * MS_PER_HOUR;
  const first = computeOffset(timeZone, start);
  const last = computeOffset(timeZone, start + MS_PER_HOUR - MS_PER_SECOND);
  if (++bucketCount > MAX_BUCKETS) {
    buckets = objectCreate(null) as Dict<Dict<number | null>>;
    bucketCount = 0;
    cache = objectCreate(null) as Dict<number | null>;
    buckets[timeZone] = cache;
  }
  if (first === last) {
    cache[bucket] = first;
    return first;
  }
  cache[bucket] = null;
  return computeOffset(timeZone, t);
}

/** Wall time at instant t in timeZone. */
export function toWall(timeZone: string, t: number): number {
  return t + offsetAt(timeZone, t);
}

/**
 * Convert wall time to an instant using the ECMA-262 `UTC(t)` disambiguation rules used by Date.
 * - In an overlap, clocks move back and the wall time repeats. Choose the earlier instant.
 * - In a gap, use the pre-transition offset to move the missing time past the transition (02:30 becomes 03:30 EDT in New York).
 */
export function localToUtc(timeZone: string, wall: number): number {
  if (!isFinite(wall)) return NaN;
  const before = offsetAt(timeZone, wall - MS_PER_DAY);
  const after = offsetAt(timeZone, wall + MS_PER_DAY);
  const t1 = wall - before;
  if (before === after && offsetAt(timeZone, t1) === before) return t1;

  // Try offsets one day before and after, plus the actual offsets at the instants those candidates produce.
  const t2 = wall - after;
  const candidates = [before, after, offsetAt(timeZone, t1), offsetAt(timeZone, t2)];
  let best = NaN;
  for (let i = 0; i < candidates.length; i++) {
    const offset = candidates[i]!;
    const t = wall - offset;
    if (offsetAt(timeZone, t) === offset && !(t >= best)) best = t;
  }
  return best === best ? best : t1;
}
