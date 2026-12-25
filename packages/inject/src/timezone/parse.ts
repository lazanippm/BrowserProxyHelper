/**
 * Parse strings in the target time zone for `Date.parse` and `new Date(string)`.
 *
 * Only local times without a zone need reinterpretation. Delegate strings with Z, a numeric offset or GMT
 * and ISO date-only forms (UTC by specification) to the native parser unchanged.
 * - For ISO local time such as `2026-03-08T02:30`, append `Z` to obtain wall time from the native parser.
 * - For implementation-defined formats such as `Nov 24 2026 10:00` and `2026/11/24`, first check for a time zone.
 *   If none is present, compare parsing with ` UTC` appended against local fields parsed in the actual zone.
 */
import {
  abs,
  apply,
  construct,
  dateGetDate,
  dateGetFullYear,
  dateGetHours,
  dateGetMilliseconds,
  dateGetMinutes,
  dateGetMonth,
  dateGetSeconds,
  dateParse,
  exec,
  NativeDate,
  slice,
} from '../natives.ts';
import { makeDate, makeDay, makeTime, MS_PER_HOUR, timeClip } from './calendar.ts';
import { localToUtc } from './math.ts';

/** Interpret ISO date-times without a zone as local time. */
const ISO_LOCAL = /^(?:[+-]\d{6}|\d{4})(?:-\d{2}(?:-\d{2})?)?T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
/** ISO date-only forms use UTC by specification. Zoned ISO date-times also ignore the default time zone. */
const ISO_ABSOLUTE =
  /^(?:[+-]\d{6}|\d{4})(?:-\d{2}(?:-\d{2})?)?(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
/** Legacy time zone keywords recognized by both V8 and SpiderMonkey. */
const ZONE_WORD = /(?:^|[^a-z])(?:z|ut|utc|gmt|[ecmp][sd]t)(?![a-z])/i;
/** Numeric offsets following a time, e.g. `10:00 -0500`, `10:00:00+08:00` or `10:00 PM +8`. */
const ZONE_OFFSET = /\d:\d{2}(?::\d{2}(?:[.,]\d+)?)?\s*(?:[ap]\.?m\.?\s*)?[+-]\s*\d/i;

/** Remove parenthesized comments ignored by legacy parsers, including the time zone name in toString output. */
function stripComments(text: string): string {
  let out = '';
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') {
      if (depth === 0) out += slice(text, start, i);
      depth++;
    } else if (c === ')' && depth > 0) {
      depth--;
      if (depth === 0) start = i + 1;
    }
  }
  return depth === 0 ? out + slice(text, start) : out;
}

/** Whether the legacy input includes time zone information. */
export function hasZoneInfo(text: string): boolean {
  const plain = stripComments(text);
  return exec(ZONE_WORD, plain) !== null || exec(ZONE_OFFSET, plain) !== null;
}

/** Convert the instant returned by the native parser to wall time in the actual zone. */
function nativeWall(t: number): number {
  const d = construct(NativeDate, [t]);
  const get = (fn: (this: Date) => number) => apply(fn, d, []);
  return makeDate(
    makeDay(get(dateGetFullYear), get(dateGetMonth), get(dateGetDate)),
    makeTime(get(dateGetHours), get(dateGetMinutes), get(dateGetSeconds), get(dateGetMilliseconds)),
  );
}

/** Parse a date in the target time zone and return its time value or NaN for invalid input. */
export function parseInZone(timeZone: string, text: string): number {
  if (exec(ISO_LOCAL, text) !== null) {
    const wall = dateParse(`${text}Z`);
    return wall === wall ? timeClip(localToUtc(timeZone, wall)) : NaN;
  }
  const t = dateParse(text);
  if (t !== t || exec(ISO_ABSOLUTE, text) !== null || hasZoneInfo(text)) return t;

  // Appending “ UTC” avoids DST effects but changes the meaning of some unusual inputs. Reading local fields always works
  // but can shift the result by an hour during a transition in the actual zone. Prefer UTC if the two differ by at most three hours.
  const fromFields = nativeWall(t);
  const asUtc = dateParse(`${text} UTC`);
  const wall = asUtc === asUtc && abs(asUtc - fromFields) <= 3 * MS_PER_HOUR ? asUtc : fromFields;
  return timeClip(localToUtc(timeZone, wall));
}
