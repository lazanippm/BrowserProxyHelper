/**
 * Capture built-ins before any page script runs. This module evaluates at document_start.
 *
 * After installation, pages can override built-ins such as `Intl.DateTimeFormat.prototype.formatToParts`,
 * `RegExp.prototype.exec` or `Math.floor`. The patches call only the references saved here
 * so those overrides cannot change behavior or observe internal calls.
 *
 * At runtime use only operators, saved references and our own functions. Pass options, descriptors and Proxy handlers
 * with null prototypes to built-ins so page-defined Object.prototype properties cannot interfere with or observe them.
 */

export const apply = Reflect.apply;
export const construct = Reflect.construct;
export const defineProperty = Reflect.defineProperty;
export const deleteProperty = Reflect.deleteProperty;
export const getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
export const getPrototypeOf = Reflect.getPrototypeOf;
export const ownKeys = Reflect.ownKeys;
export const objectCreate = Object.create;
export const setPrototypeOf = Reflect.setPrototypeOf;
export const freeze = Object.freeze;
export const functionPrototype = Function.prototype;
export const NativeProxy = Proxy;
export const NativeTypeError = TypeError;
export const NativeWeakMap = WeakMap;

export const floor = Math.floor;
export const trunc = Math.trunc;
export const abs = Math.abs;
export const min = Math.min;
export const max = Math.max;
export const isFinite = Number.isFinite;
export const isNaN = Number.isNaN;

export const NativeDate = Date;
export const dateNow = Date.now;
export const dateParse = Date.parse;
export const dateGetTime = Date.prototype.getTime;
export const dateSetTime = Date.prototype.setTime;
export const dateGetFullYear = Date.prototype.getFullYear;
export const dateGetMonth = Date.prototype.getMonth;
export const dateGetDate = Date.prototype.getDate;
export const dateGetHours = Date.prototype.getHours;
export const dateGetMinutes = Date.prototype.getMinutes;
export const dateGetSeconds = Date.prototype.getSeconds;
export const dateGetMilliseconds = Date.prototype.getMilliseconds;

export const NativeDateTimeFormat = Intl.DateTimeFormat;
export const dtfFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
export const dtfResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
export const getCanonicalLocales = Intl.getCanonicalLocales;
/** Available in Chrome 99+ and Firefox 93+. */
export const supportedValuesOf = (Intl as { supportedValuesOf?: (key: 'timeZone') => string[] })
  .supportedValuesOf;

const NativeArray = Array;
const arrayFrom = Array.from;
export const regexpExec = RegExp.prototype.exec;
export const stringSlice = String.prototype.slice;
export const weakMapGet = WeakMap.prototype.get;
export const weakMapSet = WeakMap.prototype.set;

/** Create a null-prototype object for options, descriptors and handlers passed to built-ins. */
export function bare<T extends object>(props: T): T {
  const out = objectCreate(null) as Record<PropertyKey, unknown>;
  const keys = ownKeys(props);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    out[key] = (props as Record<PropertyKey, unknown>)[key];
  }
  return out as T;
}

/** Copy a list to an array of this realm, for lists that pages receive. */
export function toArray<T>(items: readonly T[]): T[] {
  return apply(arrayFrom, NativeArray, [items]) as T[];
}

/** Run a regular expression using the saved exec without looking up `RegExp.prototype.exec` on the page. */
export function exec(pattern: RegExp, text: string): RegExpExecArray | null {
  return apply(regexpExec, pattern, [text]);
}

export function slice(text: string, start: number, end?: number): string {
  return end === undefined
    ? apply(stringSlice, text, [start])
    : apply(stringSlice, text, [start, end]);
}

/** Read a Date’s time value. For any other receiver, throw the native TypeError. */
export function timeValueOf(date: unknown): number {
  return apply(dateGetTime, date as Date, []);
}

export function setTimeValue(date: unknown, value: number): number {
  return apply(dateSetTime, date as Date, [value]);
}

/** Check for the [[DateValue]] internal slot without invoking page code. */
export function isDate(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  try {
    apply(dateGetTime, value as Date, []);
    return true;
  } catch {
    return false;
  }
}

export function formatToParts(
  formatter: Intl.DateTimeFormat,
  time: number,
): Intl.DateTimeFormatPart[] {
  return apply(dtfFormatToParts, formatter, [time]);
}

export function resolvedOptions(
  formatter: Intl.DateTimeFormat,
): Intl.ResolvedDateTimeFormatOptions {
  return apply(dtfResolvedOptions, formatter, []);
}

export function createDateTimeFormat(
  locales: string | readonly string[] | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  return construct(NativeDateTimeFormat, [locales, bare(options)]);
}
