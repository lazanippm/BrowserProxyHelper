/**
 * Convert between Gregorian calendar dates and ECMAScript time values using arithmetic alone.
 *
 * Encode wall time as milliseconds as if the local fields were UTC. For example, local 2026-03-08 02:30 becomes Date.UTC(2026, 2, 8, 2, 30).
 * Avoid Date objects because TimeClip would discard intermediate values near the ±8.64e15 limits and diverge from V8.
 */

export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;
/** ECMAScript time limit in milliseconds (±100 million days). */
export const MAX_TIME = 8.64e15;

const floor = Math.floor;
const trunc = Math.trunc;
const isFinite = Number.isFinite;

/** Days since 1970-01-01 for a Gregorian date. Months run from 1 to 12 and astronomical years may be negative. */
export function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = floor(y / 400);
  const yoe = y - era * 400;
  const mp = month > 2 ? month - 3 : month + 9;
  const doy = floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + floor(yoe / 4) - floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

/** Local time fields. Months run from 0 to 11 to match Date getters. */
export interface Fields {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

/** Split a wall time into calendar and clock fields. */
export function fieldsOf(wall: number): Fields {
  const days = floor(wall / MS_PER_DAY);
  const inDay = wall - days * MS_PER_DAY;
  const z = days + 719_468;
  const era = floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = floor((doe - floor(doe / 1460) + floor(doe / 36_524) - floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + floor(yoe / 4) - floor(yoe / 100));
  const mp = floor((5 * doy + 2) / 153);
  const month = mp < 10 ? mp + 2 : mp - 10;
  return {
    year: yoe + era * 400 + (month <= 1 ? 1 : 0),
    month,
    day: doy - floor((153 * mp + 2) / 5) + 1,
    // 1970-01-01 was a Thursday.
    weekday: (((days % 7) + 11) % 7) + 0,
    hour: floor(inDay / MS_PER_HOUR),
    minute: floor(inDay / MS_PER_MINUTE) % 60,
    second: floor(inDay / MS_PER_SECOND) % 60,
    millisecond: inDay % MS_PER_SECOND,
  };
}

/** Day number of the wall time, as defined by Day(t). */
export function dayOf(wall: number): number {
  return floor(wall / MS_PER_DAY);
}

/** Milliseconds since local midnight, as defined by TimeWithinDay(t). */
export function timeWithinDay(wall: number): number {
  return wall - floor(wall / MS_PER_DAY) * MS_PER_DAY;
}

/** ECMA-262 MakeTime. */
export function makeTime(hour: number, minute: number, second: number, ms: number): number {
  if (!isFinite(hour) || !isFinite(minute) || !isFinite(second) || !isFinite(ms)) return NaN;
  return (
    trunc(hour) * MS_PER_HOUR +
    trunc(minute) * MS_PER_MINUTE +
    trunc(second) * MS_PER_SECOND +
    trunc(ms)
  );
}

/**
 * ECMA-262 MakeDay with V8 bounds. Return NaN outside ±1,000,000 years or ±10,000,000 months.
 */
export function makeDay(year: number, month: number, date: number): number {
  if (!(year >= -1_000_000 && year <= 1_000_000 && month >= -10_000_000 && month <= 10_000_000)) {
    return NaN;
  }
  if (!isFinite(date)) return NaN;
  const m = trunc(month);
  const y = trunc(year) + floor(m / 12);
  const mn = ((m % 12) + 12) % 12;
  return daysFromCivil(y, mn + 1, 1) + trunc(date) - 1;
}

/** ECMA-262 MakeDate. */
export function makeDate(day: number, time: number): number {
  if (!isFinite(day) || !isFinite(time)) return NaN;
  const tv = day * MS_PER_DAY + time;
  return isFinite(tv) ? tv : NaN;
}

/** ECMA-262 TimeClip. The result is never negative zero. */
export function timeClip(time: number): number {
  if (!isFinite(time) || Math.abs(time) > MAX_TIME) return NaN;
  return trunc(time) + 0;
}

/** ECMA-262 MakeFullYear maps years 0–99 to 1900–1999. */
export function makeFullYear(year: number): number {
  if (Number.isNaN(year)) return NaN;
  const y = trunc(year);
  return y >= 0 && y <= 99 ? 1900 + y : y;
}

/** Combine fields into a wall time for tests and internal calculations. */
export function wallOf(fields: Omit<Fields, 'weekday'>): number {
  return makeDate(
    makeDay(fields.year, fields.month, fields.day),
    makeTime(fields.hour, fields.minute, fields.second, fields.millisecond),
  );
}
