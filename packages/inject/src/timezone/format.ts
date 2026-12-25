/**
 * Match V8 output for `Date.prototype.toString`, `toDateString`, `toTimeString` and `document.lastModified`.
 * Example output is `Tue Nov 24 2026 10:00:00 GMT-0500 (Eastern Standard Time)`.
 */
import { abs, floor, trunc } from '../natives.ts';
import { MS_PER_MINUTE, type Fields } from './calendar.ts';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/** Format years with at least four digits and a minus sign for negative years, e.g. -0001, 0099, 10000. */
function yearText(year: number): string {
  const a = abs(year);
  const digits = a < 10 ? `000${a}` : a < 100 ? `00${a}` : a < 1000 ? `0${a}` : `${a}`;
  return year < 0 ? `-${digits}` : digits;
}

/** Truncate offsets to whole minutes like getTimezoneOffset. Local mean time −4:56:02 displays as GMT-0456. */
export function offsetText(offset: number): string {
  const minutes = trunc(offset / MS_PER_MINUTE);
  const a = abs(minutes);
  return `GMT${minutes < 0 ? '-' : '+'}${pad2(floor(a / 60))}${pad2(a % 60)}`;
}

export function dateText(fields: Fields): string {
  return `${WEEKDAYS[fields.weekday]!} ${MONTHS[fields.month]!} ${pad2(fields.day)} ${yearText(fields.year)}`;
}

export function timeText(fields: Fields, offset: number, zoneName: string): string {
  return `${pad2(fields.hour)}:${pad2(fields.minute)}:${pad2(fields.second)} ${offsetText(offset)} (${zoneName})`;
}

/** Format `document.lastModified` as MM/DD/YYYY HH:MM:SS in local time. */
export function lastModifiedText(fields: Fields): string {
  return `${pad2(fields.month + 1)}/${pad2(fields.day)}/${yearText(fields.year)} ${pad2(fields.hour)}:${pad2(fields.minute)}:${pad2(fields.second)}`;
}
