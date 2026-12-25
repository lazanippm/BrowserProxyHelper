/**
 * Helpers for replacing built-ins and implementing specification operations such as ToNumber and ToPrimitive.
 * Keep writable, enumerable and configurable flags intact and use disguise to preserve the original function’s native appearance.
 */
import { disguise } from './mask.ts';
import {
  apply,
  bare,
  defineProperty,
  getOwnPropertyDescriptor,
  NativeTypeError,
  objectCreate,
} from './natives.ts';

export type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;

/** Replace target[key] with the result of make(original) and report whether the replacement succeeded. */
export function wrapMethod(
  target: object,
  key: string,
  make: (original: AnyFunction) => AnyFunction,
): boolean {
  const descriptor = getOwnPropertyDescriptor(target, key);
  if (!descriptor || typeof descriptor.value !== 'function') return false;
  const original = descriptor.value as AnyFunction;
  const replacement = disguise(make(original), key, original.length);
  return defineProperty(target, key, bare({ ...descriptor, value: replacement }));
}

/** Replace the getter on target[key] with the result of make(originalGetter). */
export function wrapGetter(
  target: object,
  key: string,
  make: (original: AnyFunction) => AnyFunction,
): boolean {
  const descriptor = getOwnPropertyDescriptor(target, key);
  if (!descriptor || typeof descriptor.get !== 'function') return false;
  const replacement = disguise(make(descriptor.get as AnyFunction), `get ${key}`, 0);
  return defineProperty(target, key, bare({ ...descriptor, get: replacement }));
}

/** Get the getter from an object literal. The getter in `{ get x() {} }` already has the native name `get x`. */
export function getterOf(object: object, key: string): AnyFunction {
  return getOwnPropertyDescriptor(object, key)!.get as AnyFunction;
}

/** Replace a data property such as global Date or Intl.DateTimeFormat while preserving its descriptor. */
export function replaceValue(target: object, key: string, value: unknown): boolean {
  const descriptor = getOwnPropertyDescriptor(target, key);
  if (!descriptor || !('value' in descriptor)) return false;
  return defineProperty(target, key, bare({ ...descriptor, value }));
}

// Specification operations implemented with operators and saved built-ins

export function toNumber(value: unknown): number {
  // Unary plus implements ToNumber and throws the native TypeError for BigInt and Symbol.
  return +(value as number);
}

export function toStringValue(value: unknown): string {
  // Template literals apply ToString, using ToPrimitive with a string hint for objects.
  return `${value as string}`;
}

export function isObject(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

const TO_PRIMITIVE = Symbol.toPrimitive;

/** ECMA-262 ToPrimitive(input) uses the default hint when no hint is supplied. */
export function toPrimitive(input: object): unknown {
  const record = input as Record<PropertyKey, unknown>;
  const exotic = record[TO_PRIMITIVE];
  if (exotic !== undefined && exotic !== null) {
    if (typeof exotic !== 'function') {
      throw new NativeTypeError('Symbol.toPrimitive is not a function');
    }
    const result = apply(exotic as AnyFunction, input, ['default']);
    if (isObject(result)) throw new NativeTypeError('Cannot convert object to primitive value');
    return result;
  }
  const valueOf = record.valueOf;
  if (typeof valueOf === 'function') {
    const result = apply(valueOf as AnyFunction, input, []);
    if (!isObject(result)) return result;
  }
  const toString = record.toString;
  if (typeof toString === 'function') {
    const result = apply(toString as AnyFunction, input, []);
    if (!isObject(result)) return result;
  }
  throw new NativeTypeError('Cannot convert object to primitive value');
}

// Default language and time zone overrides

export interface Defaults {
  /** Canonical target zone, or undefined to keep the current zone. */
  readonly timeZone: string | undefined;
  /** Target language list, or undefined to keep the current language. */
  readonly locales: readonly string[] | undefined;
}

/** Use the target language when the caller omits locales. */
export function withLocales(defaults: Defaults, locales: unknown): unknown {
  return locales === undefined && defaults.locales ? defaults.locales : locales;
}

/**
 * Use the target zone when the caller omits timeZone.
 * Inherit from the caller’s options object and override only timeZone with an accessor.
 * This preserves the order and number of native option reads, invoking each caller getter only once.
 */
export function withTimeZone(defaults: Defaults, options: unknown): unknown {
  const timeZone = defaults.timeZone;
  if (timeZone === undefined) return options;
  if (options === undefined) return bare({ timeZone });
  // Let the native implementation throw TypeError for null. Boxed primitives have no options.
  if (options === null) return options;
  if (!isObject(options)) return bare({ timeZone });
  const source = options as { timeZone?: unknown };
  return objectCreate(
    options,
    bare({
      timeZone: bare({
        get() {
          const value = source.timeZone;
          return value === undefined ? timeZone : value;
        },
        enumerable: true,
        configurable: true,
      }),
    }),
  ) as unknown;
}
