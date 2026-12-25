/**
 * Default language and time zone (ARCHITECTURE §10.4 and §10.5)
 * - Supply the target language when Intl constructors receive no locales and the target zone when Intl.DateTimeFormat receives no timeZone.
 *   This keeps `resolvedOptions()` consistent and avoids exposing the actual language, a known issue with Locale Switcher.
 * - Apply the same defaults to the toLocale* methods on Number, BigInt and String, and to localeCompare.
 * - Cover toLocaleString on Temporal types and the default time zone for Temporal.Now.
 */
import { disguiseSource } from '../mask.ts';
import { apply, bare, construct, NativeProxy } from '../natives.ts';
import {
  replaceValue,
  withLocales,
  withTimeZone,
  wrapMethod,
  type AnyFunction,
  type Defaults,
} from '../patch.ts';

/** Intl constructors that accept (locales, options). Skip any missing in older browsers. */
const CONSTRUCTORS = [
  'Collator',
  'DateTimeFormat',
  'DisplayNames',
  'DurationFormat',
  'ListFormat',
  'NumberFormat',
  'PluralRules',
  'RelativeTimeFormat',
  'Segmenter',
] as const;

type Constructor = new (...args: unknown[]) => object;

export function patchIntl(defaults: Defaults): void {
  const intl = Intl as unknown as Record<string, Constructor | undefined>;
  for (const name of CONSTRUCTORS) {
    const target = intl[name];
    if (typeof target !== 'function') continue;
    const zoned = name === 'DateTimeFormat';
    if (!defaults.locales && !(zoned && defaults.timeZone)) continue;
    const fix = (args: unknown[]) => [
      withLocales(defaults, args[0]),
      zoned ? withTimeZone(defaults, args[1]) : args[1],
    ];
    const proxy = new NativeProxy(
      target,
      bare({
        construct(t: Constructor, args: unknown[], newTarget: Constructor) {
          return construct(t, fix(args), newTarget);
        },
        // Collator, DateTimeFormat and NumberFormat support calls without new. Let other native constructors throw.
        apply(t: Constructor, thisArg: unknown, args: unknown[]) {
          return apply(t as unknown as AnyFunction, thisArg, fix(args));
        },
      }),
    );
    disguiseSource(proxy, name);
    replaceValue(target.prototype as object, 'constructor', proxy);
    replaceValue(intl, name, proxy);
  }
}

/** Prototype methods that accept (locales, options). */
function wrapLocaleMethod(
  target: object | undefined,
  key: string,
  defaults: Defaults,
  zoned: boolean,
): void {
  if (!target) return;
  wrapMethod(
    target,
    key,
    (original) =>
      ({
        [key](this: unknown, ...args: unknown[]) {
          return apply(original, this, [
            withLocales(defaults, args[0]),
            zoned ? withTimeZone(defaults, args[1]) : args[1],
          ]);
        },
      })[key]!,
  );
}

export function patchLocaleMethods(defaults: Defaults): void {
  if (defaults.locales) {
    wrapLocaleMethod(Number.prototype, 'toLocaleString', defaults, false);
    wrapLocaleMethod(BigInt.prototype, 'toLocaleString', defaults, false);
    wrapMethod(
      String.prototype,
      'localeCompare',
      (original) =>
        ({
          localeCompare(this: unknown, ...args: unknown[]) {
            return apply(original, this, [args[0], withLocales(defaults, args[1]), args[2]]);
          },
        }).localeCompare,
    );
    for (const key of ['toLocaleUpperCase', 'toLocaleLowerCase'] as const) {
      wrapMethod(
        String.prototype,
        key,
        (original) =>
          ({
            [key](this: unknown, ...args: unknown[]) {
              return apply(original, this, [withLocales(defaults, args[0])]);
            },
          })[key]!,
      );
    }
  }

  // Temporal support in Chrome 144+ and Firefox 139+
  const temporal = (globalThis as { Temporal?: Record<string, { prototype?: object } | undefined> })
    .Temporal;
  if (!temporal) return;
  for (const name of [
    'Instant',
    'ZonedDateTime',
    'PlainDateTime',
    'PlainDate',
    'PlainTime',
    'PlainYearMonth',
    'PlainMonthDay',
    'Duration',
  ]) {
    // Only Instant uses the default zone for formatting. ZonedDateTime has its own zone and Plain* types are zone-independent.
    const zoned = name === 'Instant' && defaults.timeZone !== undefined;
    if (!defaults.locales && !zoned) continue;
    wrapLocaleMethod(temporal[name]?.prototype, 'toLocaleString', defaults, zoned);
  }
}

/** Use the target time zone as the system zone for Temporal.Now. */
export function patchTemporalNow(timeZone: string): void {
  const now = (globalThis as { Temporal?: { Now?: object } }).Temporal?.Now;
  if (!now) return;
  wrapMethod(
    now,
    'timeZoneId',
    () =>
      ({
        timeZoneId() {
          return timeZone;
        },
      }).timeZoneId,
  );
  for (const key of ['plainDateTimeISO', 'plainDateISO', 'plainTimeISO', 'zonedDateTimeISO']) {
    wrapMethod(
      now,
      key,
      (original) =>
        ({
          [key](this: unknown, ...args: unknown[]) {
            return apply(original, this, [args[0] === undefined ? timeZone : args[0]]);
          },
        })[key]!,
    );
  }
}
