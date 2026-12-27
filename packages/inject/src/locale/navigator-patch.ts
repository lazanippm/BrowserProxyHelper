/**
 * Keep navigator.language and navigator.languages as getters on Navigator.prototype (ARCHITECTURE §10.5).
 * Call the original getter first to validate the receiver and preserve the Illegal invocation error for an invalid this.
 */
import { apply, freeze, toArray } from '../natives.ts';
import { getterOf, wrapGetter } from '../patch.ts';

export function patchNavigator(locales: readonly string[]): void {
  const navigatorProto = (globalThis as { Navigator?: { prototype: object } }).Navigator?.prototype;
  if (!navigatorProto || !locales.length) return;
  // The native getter returns the same frozen array on every access.
  const languages = freeze(toArray(locales));
  const primary = languages[0]!;

  wrapGetter(navigatorProto, 'language', (original) =>
    getterOf(
      {
        get language() {
          apply(original, this, []);
          return primary;
        },
      },
      'language',
    ),
  );
  wrapGetter(navigatorProto, 'languages', (original) =>
    getterOf(
      {
        get languages() {
          apply(original, this, []);
          return languages;
        },
      },
      'languages',
    ),
  );
}
