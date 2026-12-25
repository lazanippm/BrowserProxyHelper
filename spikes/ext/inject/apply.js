// S3 runs this file last in the registration. Read and delete the temporary config, then install the simplified test patches.
(() => {
  const cfg = globalThis.__ph_cfg;
  try {
    delete globalThis.__ph_cfg;
  } catch {
    /* Ignore cleanup failures. */
  }
  if (!cfg) return;

  if (cfg.tz) {
    const proto = Intl.DateTimeFormat.prototype;
    const original = proto.resolvedOptions;
    const patched = {
      resolvedOptions() {
        const result = original.call(this);
        result.timeZone = cfg.tz;
        return result;
      },
    }.resolvedOptions;
    Object.defineProperty(proto, 'resolvedOptions', {
      value: patched,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }

  if (cfg.langs.length) {
    const langs = Object.freeze([...cfg.langs]);
    const define = (name, getter) => {
      const desc = Object.getOwnPropertyDescriptor(Navigator.prototype, name);
      Object.defineProperty(Navigator.prototype, name, { ...desc, get: getter });
    };
    define(
      'language',
      {
        get language() {
          return langs[0];
        },
      }.__lookupGetter__('language'),
    );
    define(
      'languages',
      {
        get languages() {
          return langs;
        },
      }.__lookupGetter__('languages'),
    );
  }
})();
