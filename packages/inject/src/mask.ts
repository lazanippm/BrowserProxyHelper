/**
 * Preserve native function behavior and appearance (ARCHITECTURE §10.4).
 * - `Function.prototype.toString` returns a native signature such as `function getHours() { [native code] }`.
 * - Preserve name, length and property descriptors. Method shorthand creates non-constructible methods with no prototype property.
 *
 * The goal is consistent interfaces. Stack traces and other signals may still reveal patches (§10.7).
 */
import {
  apply,
  bare,
  defineProperty,
  functionPrototype,
  getOwnPropertyDescriptor,
  getPrototypeOf,
  NativeWeakMap,
  setPrototypeOf,
  weakMapGet,
  weakMapSet,
} from './natives.ts';

type AnyFunction = (...args: never[]) => unknown;

const sources = new NativeWeakMap<object, string>();

export function nativeSource(name: string): string {
  return `function ${name}() { [native code] }`;
}

/** Register a replacement function and match the original name and length. */
export function disguise<T extends object>(fn: T, name: string, length?: number): T {
  apply(weakMapSet, sources, [fn, nativeSource(name)]);
  if (typeof fn === 'function') {
    // The code may come from the page that embeds this one.
    setPrototypeOf(fn, functionPrototype);
    defineProperty(
      fn,
      'name',
      bare({ value: name, writable: false, enumerable: false, configurable: true }),
    );
    if (length !== undefined) {
      defineProperty(
        fn,
        'length',
        bare({ value: length, writable: false, enumerable: false, configurable: true }),
      );
    }
  }
  return fn;
}

/** Register only the source text for a Proxy, which forwards name and length to the target. */
export function disguiseSource(fn: object, name: string): void {
  apply(weakMapSet, sources, [fn, nativeSource(name)]);
}

/** Check for a realm’s Function.prototype, a callable with its own call, apply and bind methods. */
function isFunctionPrototype(value: unknown): value is object {
  return (
    typeof value === 'function' &&
    getOwnPropertyDescriptor(value, 'call') !== undefined &&
    getOwnPropertyDescriptor(value, 'apply') !== undefined &&
    getOwnPropertyDescriptor(value, 'bind') !== undefined
  );
}

/**
 * Patch `Function.prototype.toString` once per realm (one for each frame).
 * For an unrecognized function from another same-origin frame, call its own realm’s patched toString.
 * This prevents a page from borrowing an iframe’s toString to read the source of a patched function in this frame.
 */
export function installToStringMask(): void {
  const descriptor = getOwnPropertyDescriptor(functionPrototype, 'toString');
  if (!descriptor || typeof descriptor.value !== 'function') return;
  const original = descriptor.value as AnyFunction;

  const replacement = {
    toString(this: unknown): string {
      const known = apply(weakMapGet, sources, [this]) as string | undefined;
      if (known !== undefined) return known;
      if (typeof this === 'function') {
        const proto = getPrototypeOf(this);
        if (proto !== functionPrototype && isFunctionPrototype(proto)) {
          const foreign = getOwnPropertyDescriptor(proto, 'toString');
          if (foreign && typeof foreign.value === 'function' && foreign.value !== original) {
            return apply(foreign.value as AnyFunction, this, []) as string;
          }
        }
      }
      return apply(original, this, []) as string;
    },
  }.toString;

  disguise(replacement, 'toString', 0);
  defineProperty(functionPrototype, 'toString', bare({ ...descriptor, value: replacement }));
}
