/**
 * Frames and popups start with an empty document. Unless it stays, browsers run no content script in it, and older
 * versions of Firefox run them too late. A page can use this window at once and would see the actual values.
 *
 * Prepare such a window when the page receives it. `window[0]` and `frames.name` cannot be intercepted.
 */
import {
  apply,
  getOwnPropertyDescriptor,
  NativeWeakMap,
  weakMapGet,
  weakMapSet,
} from './natives.ts';
import { getterOf, isObject, wrapGetter, wrapMethod, type AnyFunction } from './patch.ts';

type Realm = typeof globalThis;
type Interfaces = Record<string, { prototype: object } | undefined>;

export function patchFrames(install: (realm: Realm) => void): void {
  const interfaces = globalThis as unknown as Interfaces;
  const documentProto = interfaces.Document?.prototype;
  const viewOf = documentProto && getOwnPropertyDescriptor(documentProto, 'defaultView')?.get;
  const prepared = new NativeWeakMap<object, true>();

  const prepare = (value: unknown) => {
    if (!isObject(value)) return;
    try {
      const { document, location } = value as { document: object; location: { protocol: string } };
      // Content scripts take care of loaded pages. Some of them must keep the actual values.
      if (location.protocol !== 'about:' || apply(weakMapGet, prepared, [document])) return;
      apply(weakMapSet, prepared, [document, true]);
      install(value as Realm);
    } catch {
      // The window belongs to another origin.
    }
  };

  for (const name of ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement']) {
    const proto = interfaces[name]?.prototype;
    const documentOf = proto && getOwnPropertyDescriptor(proto, 'contentDocument')?.get;
    if (!documentOf) continue;
    wrapGetter(proto, 'contentWindow', (original) =>
      getterOf(
        {
          get contentWindow() {
            const view = apply(original, this, []);
            // Frames of other origins have no document here. Pages read this often to post messages to them.
            if (apply(documentOf, this, [])) prepare(view);
            return view;
          },
        },
        'contentWindow',
      ),
    );
    wrapGetter(proto, 'contentDocument', (original) =>
      getterOf(
        {
          get contentDocument() {
            const document = apply(original, this, []);
            if (viewOf && isObject(document)) prepare(apply(viewOf, document, []));
            return document;
          },
        },
        'contentDocument',
      ),
    );
  }
  wrapMethod(
    globalThis,
    'open',
    (original): AnyFunction =>
      ({
        open(this: unknown, ...args: unknown[]) {
          const view = apply(original, this, args);
          prepare(view);
          return view;
        },
      }).open,
  );
}
