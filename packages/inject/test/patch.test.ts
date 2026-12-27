// Run the release version of apply.js in a vm context and compare it with native Date running in the target time zone.
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyScript, BROWSER_SETUP, nativeRealm, patchedRealm, type Realm } from './realm.ts';
import { withTZ, ZONES, zoneSamples } from './zones.ts';

beforeAll(async () => {
  await applyScript();
}, 60_000);

/** Run the same code in both realms and compare each result. */
const PROBE = `(input) => {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const out = [];
  for (const t of input.instants) {
    const d = new Date(t);
    out.push([
      'instant ' + new Date(t).toISOString(),
      d.toString(), d.toDateString(), d.toTimeString(),
      d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes(),
      d.getSeconds(), d.getMilliseconds(), d.getTimezoneOffset(), d.getYear(),
      d.toLocaleString('en-US'), d.toLocaleString(), d.toLocaleDateString('en-GB', { dateStyle: 'full' }),
      d.toLocaleTimeString(), String(d), d + 1,
    ]);
  }
  for (const w of input.walls) {
    const [y, mo, day, h, mi, s, ms] = w;
    const iso = pad(y, 4) + '-' + pad(mo + 1) + '-' + pad(day) + 'T' + pad(h) + ':' + pad(mi) + ':' + pad(s) + '.' + pad(ms, 3);
    const legacy = MONTHS[mo] + ' ' + day + ' ' + y + ' ' + pad(h) + ':' + pad(mi) + ':' + pad(s);
    const a = new Date(Date.UTC(2000, 0, 1));
    a.setFullYear(y, mo, day);
    a.setHours(h, mi, s, ms);
    const b = new Date(Date.UTC(y, mo, day, 12));
    b.setHours(h);
    b.setMinutes(mi, s);
    const c = new Date(Date.UTC(y, mo, 15, 12));
    c.setDate(day);
    c.setMonth(mo, day);
    out.push([
      'wall ' + w.join(','),
      new Date(y, mo, day, h, mi, s, ms).getTime(),
      new Date(y, mo, day, h).getTime(),
      Date.parse(iso), Date.parse(iso.slice(0, 16)), new Date(legacy).getTime(),
      Date.parse(legacy.replace(/ /g, '/')),
      a.getTime(), b.getTime(), c.getTime(),
    ]);
  }
  return out;
}`;

type Rows = unknown[][];

/**
 * Known differences arise where historical ICU daylight flags cannot be inferred from total offsets alone. Only the name
 * in parentheses in toString differs. Offsets, local times and parsing still match. See src/timezone/names.ts.
 */
// No exceptions yet. If tzdata changes, use the format { zone: [[startDate, endDate], …] }.
const KNOWN_NAME_DIFFERENCES: Record<string, Array<[string, string]>> = {};

const withoutName = (value: unknown) =>
  typeof value === 'string' ? value.replace(/ \([^)]*\)/g, '') : value;

function mismatches(zone: string, expected: Rows, actual: Rows): string[] {
  const known = KNOWN_NAME_DIFFERENCES[zone] ?? [];
  const out: string[] = [];
  for (let i = 0; i < expected.length; i++) {
    const e = expected[i]!;
    const a = actual[i]!;
    const label = String(e[0]);
    const instant = label.startsWith('instant ') ? label.slice(8, 18) : null;
    const tolerated =
      instant !== null && known.some(([from, to]) => instant >= from && instant <= to);
    for (let j = 1; j < e.length; j++) {
      if (JSON.stringify(e[j]) === JSON.stringify(a[j])) continue;
      if (tolerated && withoutName(e[j]) === withoutName(a[j])) continue;
      out.push(`${label} #${j}: expected ${JSON.stringify(e[j])} got ${JSON.stringify(a[j])}`);
    }
  }
  return out;
}

describe('Time zone patches match native behavior', () => {
  for (const [index, zone] of ZONES.entries()) {
    it(zone, async () => {
      const input = withTZ(zone, () =>
        zoneSamples(2000 + index, { randomCount: 150, maxTransitions: 120 }),
      );
      const expected = withTZ(zone, () =>
        nativeRealm().json<Rows>(`(${PROBE})(${JSON.stringify(input)})`),
      );
      const patched = await patchedRealm({ tz: zone });
      const other = zone === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo';
      const actual = withTZ(other, () =>
        patched.json<Rows>(`(${PROBE})(${JSON.stringify(input)})`),
      );
      expect(input.instants.length).toBeGreaterThan(150);
      expect(actual.length).toBe(expected.length);
      expect(mismatches(zone, expected, actual).slice(0, 8)).toEqual([]);

      const misc = `[
        new Intl.DateTimeFormat().resolvedOptions().timeZone,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).resolvedOptions().timeZone,
        typeof Temporal === 'undefined' ? null : Temporal.Now.timeZoneId(),
        typeof Temporal === 'undefined' ? null : Temporal.Now.zonedDateTimeISO().timeZoneId,
        typeof Temporal === 'undefined' ? null : Temporal.Instant.fromEpochMilliseconds(0).toLocaleString(),
        Date().slice(24),
      ]`;
      const nativeMisc = withTZ(zone, () => nativeRealm().json(misc));
      const patchedMisc = withTZ(other, () => patched.json(misc));
      expect(patchedMisc).toEqual(nativeMisc);
    });
  }
});

/** How the built-ins look to a page. */
const LOOK = `(() => {
  const fnInfo = (fn) => fn === undefined ? null : [
    fn.name, fn.length, Function.prototype.toString.call(fn), 'prototype' in fn,
    Object.getOwnPropertyNames(fn).sort().join(','),
    (() => { try { new fn(); return 'constructed'; } catch (e) { return e.constructor.name; } })(),
  ];
  const desc = (o, k) => { const d = Object.getOwnPropertyDescriptor(o, k); return d && [d.writable, d.enumerable, d.configurable, typeof d.get, typeof d.value]; };
  const methods = ['getHours', 'setHours', 'setMilliseconds', 'getTimezoneOffset', 'toString', 'toTimeString',
    'toLocaleString', 'getYear', 'setYear'];
  class Sub extends Date {}
  return {
    methods: methods.map((m) => [m, fnInfo(Date.prototype[m]), desc(Date.prototype, m)]),
    parse: fnInfo(Date.parse),
    date: [Function.prototype.toString.call(Date), Date.name, Date.length, typeof Date,
      Date.prototype.constructor === Date, new Date() instanceof Date, Object.getOwnPropertyNames(Date).sort().join(','),
      desc(globalThis, 'Date'), String(Date), Date.prototype.constructor.name],
    sub: [new Sub(0) instanceof Sub, new Sub(0) instanceof Date, Object.getPrototypeOf(new Sub(0)) === Sub.prototype],
    toStringItself: fnInfo(Function.prototype.toString),
    dtf: [Function.prototype.toString.call(Intl.DateTimeFormat), Intl.DateTimeFormat.name, Intl.DateTimeFormat.length,
      Intl.DateTimeFormat.prototype.constructor === Intl.DateTimeFormat, new Intl.DateTimeFormat() instanceof Intl.DateTimeFormat,
      desc(Intl, 'DateTimeFormat'), typeof Intl.DateTimeFormat.supportedLocalesOf],
    numberToLocale: fnInfo(Number.prototype.toLocaleString),
    localeCompare: fnInfo(String.prototype.localeCompare),
    errors: [
      (() => { try { Date.prototype.getHours.call({}); } catch (e) { return [e.constructor.name, e.message]; } })(),
      (() => { try { Date.prototype.toString.call(1); } catch (e) { return [e.constructor.name, e.message]; } })(),
      (() => { try { Function.prototype.toString.call({}); } catch (e) { return e.constructor.name; } })(),
      (() => { try { new Date(Symbol()); } catch (e) { return e.constructor.name; } })(),
      (() => { try { new Date(1n); } catch (e) { return e.constructor.name; } })(),
      (() => { try { Intl.ListFormat(); } catch (e) { return e.constructor.name; } })(),
    ],
    temporal: typeof Temporal === 'undefined' ? null : fnInfo(Temporal.Now.timeZoneId),
  };
})()`;

describe('Native function appearance', () => {
  it('replacement functions and constructors match native ones in the same realm', async () => {
    const expected = nativeRealm().json(LOOK);
    const patched = await patchedRealm({ tz: 'America/New_York', langs: ['en-US'] });
    expect(patched.json(LOOK)).toEqual(expected);
  });

  it('toString from another same-origin frame also returns a native signature', async () => {
    const a = await patchedRealm({ tz: 'America/New_York' });
    const b = await patchedRealm({ tz: 'America/New_York' });
    (b.context as Record<string, unknown>).foreign = a.run(
      '[Date, Date.prototype.getHours, Function.prototype.toString]',
    );
    expect(b.json('foreign.map((f) => Function.prototype.toString.call(f))')).toEqual([
      'function Date() { [native code] }',
      'function getHours() { [native code] }',
      'function toString() { [native code] }',
    ]);
  });

  it('subclassing and instanceof work and subclasses interpret local time in the target zone', async () => {
    const patched = await patchedRealm({ tz: 'America/New_York' });
    expect(
      patched.json(`(() => { class Sub extends Date { hour() { return this.getHours(); } }
        const s = new Sub(2026, 2, 8, 2, 30); return [s.hour(), s instanceof Sub, s instanceof Date, s.toISOString()]; })()`),
    ).toEqual([3, true, true, '2026-03-08T07:30:00.000Z']);
  });

  it('overriding built-ins after installation neither changes patch behavior nor exposes internal calls', async () => {
    const patched = await patchedRealm({ tz: 'America/New_York' });
    // V8 renders the names in the host locale. Compare both seasons against the native engine.
    const [winter, summer] = withTZ('America/New_York', () => [
      new Date(1795514400000).toString(),
      new Date(Date.UTC(2026, 2, 8, 7, 30)).toString(),
    ]);
    const result = withTZ('Asia/Tokyo', () =>
      patched.json(`(() => {
        const calls = [];
        const spy = (name) => function () { calls.push(name); throw new Error('spy ' + name); };
        Intl.DateTimeFormat.prototype.formatToParts = spy('formatToParts');
        Intl.DateTimeFormat.prototype.resolvedOptions = spy('resolvedOptions');
        RegExp.prototype.exec = spy('exec');
        String.prototype.slice = spy('slice');
        WeakMap.prototype.get = spy('weakmap');
        Math.floor = spy('floor');
        Math.trunc = spy('trunc');
        Reflect.apply = spy('apply');
        Object.defineProperty(Object.prototype, 'get', { get() { calls.push('Object.prototype.get'); return undefined; }, configurable: true });
        Object.defineProperty(Object.prototype, 'timeZone', { get() { calls.push('Object.prototype.timeZone'); return undefined; }, configurable: true });
        const d = new Date(2026, 2, 8, 2, 30);
        const out = [d.getHours(), d.getTimezoneOffset(), Date.parse('Mar 8 2026 02:30'), new Date(1795514400000).toString(),
          Function.prototype.toString.call(Date), Date.prototype.toString.call(d), d.toDateString()];
        delete Object.prototype.get;
        delete Object.prototype.timeZone;
        return [out, calls];
      })()`),
    );
    expect(result).toEqual([
      [
        3,
        240,
        Date.UTC(2026, 2, 8, 7, 30),
        winter,
        'function Date() { [native code] }',
        summer,
        'Sun Mar 08 2026',
      ],
      [],
    ]);
  });
});

describe('Windows that have not loaded yet', () => {
  /** The page can hand out one window, as an iframe element and window.open do. */
  const PARENT = `${BROWSER_SETUP}
    globalThis.Document = class Document { get defaultView() { return child; } };
    globalThis.HTMLIFrameElement = class HTMLIFrameElement {
      get contentWindow() { return child; }
      get contentDocument() { return new Document(); }
    };
    globalThis.open = function open() { return child; };
  `;
  const childRealm = (protocol: string) => {
    const child = nativeRealm(
      `${BROWSER_SETUP} globalThis.document = {}; globalThis.location = { protocol: '${protocol}' };`,
    );
    return { child, window: child.run<object>('globalThis') };
  };
  const VALUES = `[Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(0).getHours(),
    navigator.language, navigator.languages, (1234.5).toLocaleString()]`;
  const TOKYO = ['Asia/Tokyo', 9, 'de-DE', ['de-DE', 'de'], '1.234,5'];
  const config = { tz: 'Asia/Tokyo', langs: ['de-DE', 'de'], setup: PARENT };

  it.each([
    'new HTMLIFrameElement().contentWindow',
    'new HTMLIFrameElement().contentDocument.defaultView',
    'open()',
  ])('%s returns a window with the same identity', async (code) => {
    const parent = await patchedRealm(config);
    const { child, window } = childRealm('about:');
    (parent.context as Record<string, unknown>).child = window;
    const real = child.json(VALUES);
    expect(real).not.toEqual(TOKYO);
    expect(parent.run(code)).toBe(window);
    expect(child.json(VALUES)).toEqual(TOKYO);
    expect(child.json(LOOK)).toEqual(nativeRealm(BROWSER_SETUP).json(LOOK));
    // Nothing may show that another realm supplied the code.
    expect(
      child.json(`[Date.prototype.getHours instanceof Function, Date instanceof Function,
          navigator.languages instanceof Array, Function.prototype.toString instanceof Function]`),
    ).toEqual([true, true, true, true]);

    // Browsers can keep the window when the page loads and run the content scripts in it.
    child.run('globalThis.first = Date.prototype.getHours');
    child.run('globalThis.__ph_cfg = { langs: ["de-DE", "de"], tz: "Asia/Tokyo" };');
    child.run(await applyScript());
    expect(child.json(VALUES)).toEqual(TOKYO);
    expect(child.json(LOOK)).toEqual(nativeRealm(BROWSER_SETUP).json(LOOK));
    expect(child.json('first.call(new Date(0))')).toBe(9);
    expect(child.run(`'__ph_cfg' in globalThis`)).toBe(false);
  });

  it('leaves loaded pages to the content scripts, and other origins alone', async () => {
    const parent = await patchedRealm(config);
    const { child, window } = childRealm('https:');
    const real = child.json(VALUES);
    (parent.context as Record<string, unknown>).child = window;
    expect(parent.run('open()')).toBe(window);
    expect(child.json(VALUES)).toEqual(real);

    parent.run(`child = Object.defineProperty({}, 'location', {
      get() { throw new Error('Blocked a frame with another origin'); },
    })`);
    expect(parent.run('open() === child')).toBe(true);
    expect(parent.run('child = null; open()')).toBeNull();
  });
});

describe('Language patches', () => {
  let realm: Realm;
  beforeAll(async () => {
    realm = await patchedRealm({ tz: 'Asia/Tokyo', langs: ['ja-JP', 'ja'], setup: BROWSER_SETUP });
  });

  it('navigator.language and navigator.languages remain getters', () => {
    expect(
      realm.json(`(() => {
        const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'language');
        return [navigator.language, navigator.languages, navigator.languages === navigator.languages,
          Object.isFrozen(navigator.languages), d.get.name, Function.prototype.toString.call(d.get),
          'value' in d, (() => { try { d.get.call({}); } catch (e) { return e.message; } })()];
      })()`),
    ).toEqual([
      'ja-JP',
      ['ja-JP', 'ja'],
      true,
      true,
      'get language',
      'function get language() { [native code] }',
      false,
      'Illegal invocation',
    ]);
  });

  it('Intl defaults, toLocaleString methods and localeCompare', () => {
    // Each constructor negotiates its own supported locales (e.g. only `ja` for Collator). Compare with the same explicit list.
    const pairs = realm.json<Array<[string, string]>>(`[
      ['Collator', {}], ['DateTimeFormat', {}], ['NumberFormat', {}], ['PluralRules', {}],
      ['RelativeTimeFormat', {}], ['ListFormat', {}], ['Segmenter', {}], ['DisplayNames', { type: 'region' }],
    ].map(([name, options]) => [
      new Intl[name](undefined, options).resolvedOptions().locale,
      new Intl[name](['ja-JP', 'ja'], options).resolvedOptions().locale,
    ])`);
    for (const [implicit, explicit] of pairs) expect(implicit).toBe(explicit);

    const results = realm.json<unknown[]>(`[
      new Intl.DateTimeFormat().resolvedOptions().locale,
      new Intl.NumberFormat().resolvedOptions().locale,
      Intl.NumberFormat('de-DE').resolvedOptions().locale,
      (1234567.891).toLocaleString() === (1234567.891).toLocaleString('ja-JP'),
      (12345678901234567890n).toLocaleString() === (12345678901234567890n).toLocaleString('ja-JP'),
      new Date(0).toLocaleString() === new Date(0).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }),
      new Date(0).toString(),
      'a'.localeCompare('b') === 'a'.localeCompare('b', 'ja-JP'),
      typeof Temporal === 'undefined' ? true :
        Temporal.Instant.fromEpochMilliseconds(0).toLocaleString() ===
        Temporal.Instant.fromEpochMilliseconds(0).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }),
    ]`);
    expect(results).toEqual([
      'ja-JP',
      'ja-JP',
      'de-DE',
      true,
      true,
      true,
      'Thu Jan 01 1970 09:00:00 GMT+0900 (日本標準時)',
      true,
      true,
    ]);
  });

  it('language-only mode preserves local time and localizes the zone name in toString', async () => {
    // Open the page in the Berlin time zone and keep the actual zone fixed for its lifetime.
    process.env.TZ = 'Europe/Berlin';
    const onlyLocale = await patchedRealm({ langs: ['de-DE'], setup: BROWSER_SETUP });
    const code = `[new Date(Date.UTC(2026, 0, 15)).toString(), new Date(Date.UTC(2026, 6, 15)).getHours(),
      new Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language]`;
    expect(withTZ('Europe/Berlin', () => onlyLocale.json(code))).toEqual([
      'Thu Jan 15 2026 01:00:00 GMT+0100 (Mitteleuropäische Normalzeit)',
      2,
      'Europe/Berlin',
      'de-DE',
    ]);
  });
});

describe('Value files and temporary config', () => {
  it('apply.js deletes the temporary config and skips installation for an empty config', async () => {
    const none = await patchedRealm({});
    const native = nativeRealm();
    const look = `[('__ph_cfg' in globalThis), Function.prototype.toString.call(Function.prototype.toString),
      Object.getOwnPropertyDescriptor(Function.prototype, 'toString').value === Function.prototype.toString,
      Date.prototype.getHours.toString()]`;
    expect(none.json(look)).toEqual(native.json(look));
    expect(none.json(look)).toEqual([
      false,
      'function toString() { [native code] }',
      true,
      'function getHours() { [native code] }',
    ]);
  });

  it('hides WebRTC APIs', async () => {
    const hidden = await patchedRealm({ webrtc: true, setup: BROWSER_SETUP });
    expect(
      hidden.json(
        `[typeof RTCPeerConnection, 'RTCPeerConnection' in globalThis, typeof RTCDataChannel, '__ph_cfg' in globalThis]`,
      ),
    ).toEqual(['undefined', false, 'undefined', false]);
    const shown = await patchedRealm({ tz: 'UTC', setup: BROWSER_SETUP });
    expect(shown.run('typeof RTCPeerConnection')).toBe('function');
  });

  it('ignores invalid time zones and languages', async () => {
    const realm = await patchedRealm({
      tz: 'Mars/Base',
      langs: ['!!', 'fr-FR'],
      setup: BROWSER_SETUP,
    });
    expect(
      realm.json(`[navigator.languages, new Intl.NumberFormat().resolvedOptions().locale]`),
    ).toEqual([['fr-FR'], 'fr-FR']);
    const tzOnly = await patchedRealm({ tz: 'Mars/Base' });
    expect(tzOnly.run('Function.prototype.toString.call(Date.prototype.getHours)')).toBe(
      'function getHours() { [native code] }',
    );
  });

  it('leaves no new globals on the page', async () => {
    const context = vm.createContext({});
    const before = vm.runInContext(
      'Object.getOwnPropertyNames(globalThis).sort().join()',
      context,
    ) as string;
    vm.runInContext('globalThis.__ph_cfg = { langs: ["en-US"], tz: "UTC" };', context);
    vm.runInContext(await applyScript(), context);
    expect(vm.runInContext('Object.getOwnPropertyNames(globalThis).sort().join()', context)).toBe(
      before,
    );
  });
});

describe('All time zones match native behavior over the current year', () => {
  it('toString, getTimezoneOffset, local construction and the Intl default zone', async () => {
    const now = Date.now();
    const instants = Array.from({ length: 25 }, (_, k) => now - k * 15 * 86_400_000);
    const probe = `(${JSON.stringify(instants)}).map((t) => {
      const d = new Date(t);
      return [d.toString(), d.getTimezoneOffset(), new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), 30).getTime()];
    }).concat([[new Intl.DateTimeFormat().resolvedOptions().timeZone]])`;
    const bad: string[] = [];
    for (const zone of Intl.supportedValuesOf('timeZone')) {
      const expected = withTZ(zone, () => nativeRealm().json<unknown[][]>(probe));
      const realm = await patchedRealm({ tz: zone });
      const actual = withTZ(zone === 'UTC' ? 'Asia/Tokyo' : 'UTC', () =>
        realm.json<unknown[][]>(probe),
      );
      const first = expected.findIndex(
        (row, i) => JSON.stringify(row) !== JSON.stringify(actual[i]),
      );
      if (first >= 0)
        bad.push(
          `${zone}: ${JSON.stringify(expected[first])} got ${JSON.stringify(actual[first])}`,
        );
    }
    expect(bad).toEqual([]);
  }, 120_000);
});
