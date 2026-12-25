/**
 * The Date patch (ARCHITECTURE §10.4) covers construction, Date(), Date.parse, local getters and setters,
 * the toString family, toLocale*String and document.lastModified. Compute the offset for each instant.
 *
 * Match V8 in Chrome for differential tests against native behavior, including argument coercion order,
 * transition disambiguation, ±8.64e15 limits, getTimezoneOffset truncation and receiver error messages.
 */
import { disguiseSource } from '../mask.ts';
import {
  apply,
  bare,
  construct,
  dateNow,
  dateParse,
  isDate,
  NativeDate,
  NativeProxy,
  setTimeValue,
  timeValueOf,
  trunc,
} from '../natives.ts';
import {
  getterOf,
  isObject,
  replaceValue,
  toNumber,
  toPrimitive,
  toStringValue,
  withLocales,
  withTimeZone,
  wrapGetter,
  wrapMethod,
  type Defaults,
} from '../patch.ts';
import {
  dayOf,
  fieldsOf,
  makeDate,
  makeDay,
  makeFullYear,
  makeTime,
  MAX_TIME,
  MS_PER_DAY,
  MS_PER_MINUTE,
  timeClip,
  timeWithinDay,
  type Fields,
} from './calendar.ts';
import { dateText, lastModifiedText, timeText } from './format.ts';
import { localToUtc, offsetAt } from './math.ts';
import { createZoneNamer } from './names.ts';
import { parseInZone } from './parse.ts';

export interface DatePatchOptions {
  /** Use the target time zone for calculations, or the actual zone if only language changes. */
  timeZone: string;
  /** When false, replace only toString and toTimeString to localize the parenthesized time zone name. */
  spoofZone: boolean;
  /** Language used for time zone names. */
  nameLocale: string;
  /** Installation time serves as the reference for current time zone names. */
  now: number;
  defaults: Defaults;
}

/** V8 kMaxTimeBeforeUTCInMs. Local times outside this range are invalid. */
const LOCAL_LIMIT = MAX_TIME + 10 * MS_PER_DAY;

type Body = (self: object, args: unknown[]) => unknown;
type AnyConstructor = new (...args: unknown[]) => object;
const DateConstructorRef = NativeDate as unknown as AnyConstructor;

export function patchDate(options: DatePatchOptions): void {
  const { timeZone, spoofZone, nameLocale, now, defaults } = options;
  const proto = NativeDate.prototype;

  let namer: ((t: number) => string) | undefined;
  const zoneName = (t: number) => (namer ??= createZoneNamer(timeZone, nameLocale, now))(t);

  /** Local wall time, or NaN for an invalid date. */
  const wallOf = (self: object) => {
    const t = timeValueOf(self);
    return t === t ? t + offsetAt(timeZone, t) : NaN;
  };
  const localFields = (self: object): Fields | null => {
    const wall = wallOf(self);
    return wall === wall ? fieldsOf(wall) : null;
  };
  /** Convert local time to a time value as in V8 SetLocalDateValue. */
  const fromWall = (wall: number) =>
    wall >= -LOCAL_LIMIT && wall <= LOCAL_LIMIT ? timeClip(localToUtc(timeZone, wall)) : NaN;
  const setWall = (self: object, wall: number) => setTimeValue(self, fromWall(wall));

  const stringOf = (t: number) => {
    if (t !== t) return 'Invalid Date';
    const offset = offsetAt(timeZone, t);
    const fields = fieldsOf(t + offset);
    return `${dateText(fields)} ${timeText(fields, offset, zoneName(t))}`;
  };

  /**
   * Replace Date.prototype[key]. For non-Date receivers, delegate to the native method to preserve its error.
   * V8 varies the message by method. For example, toString reports “Method Date.prototype.toString called on incompatible receiver”.
   */
  const define = (key: string, body: Body) =>
    wrapMethod(
      proto,
      key,
      (original) =>
        ({
          [key](this: unknown, ...args: unknown[]) {
            return isDate(this) ? body(this as object, args) : apply(original, this, args);
          },
        })[key]!,
    );

  // Replace the toString family even in language-only mode to localize the zone name.
  define('toString', (self) => stringOf(timeValueOf(self)));
  define('toTimeString', (self) => {
    const t = timeValueOf(self);
    if (t !== t) return 'Invalid Date';
    const offset = offsetAt(timeZone, t);
    return timeText(fieldsOf(t + offset), offset, zoneName(t));
  });

  // Supply default language and time zone settings to toLocale*String.
  for (const key of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    wrapMethod(
      proto,
      key,
      (original) =>
        ({
          [key](this: unknown, ...args: unknown[]) {
            return apply(original, this, [
              withLocales(defaults, args[0]),
              withTimeZone(defaults, args[1]),
            ]);
          },
        })[key]!,
    );
  }

  if (!spoofZone) return;

  define('toDateString', (self) => {
    const f = localFields(self);
    return f ? dateText(f) : 'Invalid Date';
  });

  // Local getters
  define('getDate', (self) => localFields(self)?.day ?? NaN);
  define('getDay', (self) => localFields(self)?.weekday ?? NaN);
  define('getFullYear', (self) => localFields(self)?.year ?? NaN);
  define('getHours', (self) => localFields(self)?.hour ?? NaN);
  define('getMilliseconds', (self) => localFields(self)?.millisecond ?? NaN);
  define('getMinutes', (self) => localFields(self)?.minute ?? NaN);
  define('getMonth', (self) => localFields(self)?.month ?? NaN);
  define('getSeconds', (self) => localFields(self)?.second ?? NaN);
  define('getYear', (self) => {
    const f = localFields(self);
    return f ? f.year - 1900 : NaN;
  });
  define('getTimezoneOffset', (self) => {
    const t = timeValueOf(self);
    // V8 truncates to whole minutes toward zero, so local mean time −4:56:02 gives 296.
    return t === t ? trunc(-offsetAt(timeZone, t) / MS_PER_MINUTE) + 0 : NaN;
  });

  // Local setters follow V8 coercion order. Convert the first argument before reading the time value.
  define('setMilliseconds', (self, args) => {
    const milli = toNumber(args[0]);
    const wall = wallOf(self);
    if (wall !== wall) return setTimeValue(self, NaN);
    const f = fieldsOf(wall);
    return setWall(self, makeDate(dayOf(wall), makeTime(f.hour, f.minute, f.second, milli)));
  });
  define('setSeconds', (self, args) => {
    const s = toNumber(args[0]);
    const wall = wallOf(self);
    if (wall !== wall) return setTimeValue(self, NaN);
    const f = fieldsOf(wall);
    const milli = args.length >= 2 ? toNumber(args[1]) : f.millisecond;
    return setWall(self, makeDate(dayOf(wall), makeTime(f.hour, f.minute, s, milli)));
  });
  define('setMinutes', (self, args) => {
    const m = toNumber(args[0]);
    const wall = wallOf(self);
    if (wall !== wall) return setTimeValue(self, NaN);
    const f = fieldsOf(wall);
    let s = f.second;
    let milli = f.millisecond;
    if (args.length >= 2) {
      s = toNumber(args[1]);
      if (args.length >= 3) milli = toNumber(args[2]);
    }
    return setWall(self, makeDate(dayOf(wall), makeTime(f.hour, m, s, milli)));
  });
  define('setHours', (self, args) => {
    const h = toNumber(args[0]);
    const wall = wallOf(self);
    if (wall !== wall) return setTimeValue(self, NaN);
    const f = fieldsOf(wall);
    let m = f.minute;
    let s = f.second;
    let milli = f.millisecond;
    if (args.length >= 2) {
      m = toNumber(args[1]);
      if (args.length >= 3) {
        s = toNumber(args[2]);
        if (args.length >= 4) milli = toNumber(args[3]);
      }
    }
    return setWall(self, makeDate(dayOf(wall), makeTime(h, m, s, milli)));
  });
  define('setDate', (self, args) => {
    const dt = toNumber(args[0]);
    const wall = wallOf(self);
    if (wall !== wall) return setTimeValue(self, NaN);
    const f = fieldsOf(wall);
    return setWall(self, makeDate(makeDay(f.year, f.month, dt), timeWithinDay(wall)));
  });
  define('setMonth', (self, args) => {
    const m = toNumber(args[0]);
    const wall = wallOf(self);
    if (wall !== wall) return setTimeValue(self, NaN);
    const f = fieldsOf(wall);
    const dt = args.length >= 2 ? toNumber(args[1]) : f.day;
    return setWall(self, makeDate(makeDay(f.year, m, dt), timeWithinDay(wall)));
  });
  define('setFullYear', (self, args) => {
    const y = toNumber(args[0]);
    // For invalid dates, start at +0 UTC rather than +0 in local time.
    const wall = wallOf(self);
    const f = wall === wall ? fieldsOf(wall) : null;
    let m = f ? f.month : 0;
    let dt = f ? f.day : 1;
    if (args.length >= 2) {
      m = toNumber(args[1]);
      if (args.length >= 3) dt = toNumber(args[2]);
    }
    return setWall(self, makeDate(makeDay(y, m, dt), f ? timeWithinDay(wall) : 0));
  });
  define('setYear', (self, args) => {
    const y = makeFullYear(toNumber(args[0]));
    const wall = wallOf(self);
    const f = wall === wall ? fieldsOf(wall) : null;
    return setWall(
      self,
      makeDate(makeDay(y, f ? f.month : 0, f ? f.day : 1), f ? timeWithinDay(wall) : 0),
    );
  });

  // ── Date.parse ──
  wrapMethod(
    NativeDate,
    'parse',
    () =>
      ({
        parse(this: unknown, text: unknown) {
          return parseInZone(timeZone, toStringValue(text));
        },
      }).parse,
  );

  // Wrap the constructor in a Proxy to preserve name, length, prototype, static methods, instanceof and subclassing.
  const handler = bare({
    construct(_target: DateConstructor, args: unknown[], newTarget: AnyConstructor) {
      const count = args.length;
      if (count === 0) return construct(DateConstructorRef, [], newTarget);
      if (count === 1) {
        const value = args[0];
        // When given another Date, the native constructor copies its time value without calling page code.
        if (isDate(value)) return construct(DateConstructorRef, [value], newTarget);
        const primitive = isObject(value) ? toPrimitive(value) : value;
        return construct(
          DateConstructorRef,
          [typeof primitive === 'string' ? parseInZone(timeZone, primitive) : primitive],
          newTarget,
        );
      }
      const y = toNumber(args[0]);
      const m = toNumber(args[1]);
      const dt = count > 2 ? toNumber(args[2]) : 1;
      const h = count > 3 ? toNumber(args[3]) : 0;
      const min = count > 4 ? toNumber(args[4]) : 0;
      const s = count > 5 ? toNumber(args[5]) : 0;
      const ms = count > 6 ? toNumber(args[6]) : 0;
      const wall = makeDate(makeDay(makeFullYear(y), m, dt), makeTime(h, min, s, ms));
      return construct(DateConstructorRef, [fromWall(wall)], newTarget);
    },
    // Called as a function, Date() ignores its arguments and returns a string for the current time.
    apply() {
      return stringOf(dateNow());
    },
  });
  const DateProxy = new NativeProxy(NativeDate, handler);
  disguiseSource(DateProxy, 'Date');
  replaceValue(proto, 'constructor', DateProxy);
  replaceValue(globalThis, 'Date', DateProxy);

  // The browser normally formats document.lastModified in the actual time zone.
  const documentProto = (globalThis as { Document?: { prototype: object } }).Document?.prototype;
  if (documentProto) {
    wrapGetter(documentProto, 'lastModified', (original) =>
      getterOf(
        {
          get lastModified() {
            const raw = apply(original, this, []) as string;
            const t = dateParse(raw);
            return t === t ? lastModifiedText(fieldsOf(t + offsetAt(timeZone, t))) : raw;
          },
        },
        'lastModified',
      ),
    );
  }
}
