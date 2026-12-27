// M5 end-to-end tests cover proxy-based time zones and languages, consistency checks, Accept-Language, WebRTC policy and exclusions.
import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { PORTS } from './servers/index.ts';
import { GATHER_CANDIDATES } from './servers/stun.ts';
import { READ_WINDOWS } from './servers/windows.ts';
import { expect, test, type RpcCaller } from './fixtures.ts';

const CHECK_PAGE = readFileSync(new URL('../../tools/check/index.html', import.meta.url), 'utf8');

/** Build a flag emoji from a country code to avoid literal emoji in the source. */
const flag = (code: string) =>
  String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

const JP_NODE = `${flag('JP')} 日本 01`;
const PROFILE = `
proxies:
  - { name: "${JP_NODE}", type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: Proxy selection, type: select, proxies: ["${JP_NODE}"] }
rules:
  - DOMAIN-SUFFIX,real.test,DIRECT
  - MATCH,Proxy selection
`;

interface CheckResult {
  consistent: boolean;
  checks: Array<{ name: string; value: unknown; ok: boolean | null }>;
  values: Record<string, unknown>;
}

interface IdentityView {
  identity: { source: string; country?: string };
  applied: { timezone?: string; locales?: string[]; acceptLanguage: string | null } | null;
  reloadNeeded: boolean;
  webrtc: { value: string | null; control: string | null; desired: string | null };
}

type HostAccess = 'ON_CLICK' | 'ON_ALL_SITES';

/** Change "Site access" for the extension as its page in the browser settings does. */
async function setHostAccess(context: BrowserContext, extensionId: string, hostAccess: HostAccess) {
  const page = await context.newPage();
  await page.goto('chrome://extensions/');
  await page.evaluate(
    (update) => {
      type Update = (update: object, done: () => void) => void;
      const api = chrome as unknown as {
        developerPrivate: { updateExtensionConfiguration: Update };
      };
      return new Promise<void>((resolve) =>
        api.developerPrivate.updateExtensionConfiguration(update, resolve),
      );
    },
    { extensionId, hostAccess },
  );
  await page.close();
}

interface Settings {
  identity: Record<string, unknown>;
  webrtc: Record<string, unknown>;
}

test.beforeEach(({ network }) => {
  network.origin.pages.set('/check', { body: CHECK_PAGE });
});

async function enableIdentity(rpc: RpcCaller, patch: Record<string, unknown> = {}) {
  const settings = await rpc<Settings>('getSettings');
  await rpc('updateSettings', {
    patch: { identity: { ...settings.identity, mode: 'auto', ...patch } },
  });
}

async function check(page: Page, host: string): Promise<CheckResult> {
  await page.goto(`http://${host}:${PORTS.origin}/check`);
  return page.evaluate(
    () => (window as unknown as { phCheckReady: Promise<CheckResult> }).phCheckReady,
  );
}

const failures = (result: CheckResult) => result.checks.filter((c) => c.ok === false);

test('A Japanese proxy sets a consistent time zone, language and Accept-Language header', async ({
  context,
  rpc,
  extensionPage,
}) => {
  await rpc('addLocalProfile', { name: 'identity', text: PROFILE });
  await enableIdentity(rpc);
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).applied?.timezone)
    .toBe('Asia/Tokyo');
  const view = await rpc<IdentityView>('getIdentity', {});
  expect(view.identity).toMatchObject({ source: 'name', country: 'JP' });
  expect(view.applied).toMatchObject({
    locales: ['ja-JP', 'ja'],
    acceptLanguage: 'ja-JP,ja;q=0.9',
  });

  const page = await context.newPage();
  const result = await check(page, 'www.check.test');
  expect(failures(result)).toEqual([]);
  expect(result.values['Intl default time zone']).toBe('Asia/Tokyo');
  expect(result.values['navigator.language']).toBe('ja-JP');
  expect(result.values['navigator.languages']).toEqual(['ja-JP', 'ja']);
  expect(result.values['Accept-Language']).toBe('ja-JP,ja;q=0.9');
  expect(String(result.values['Date#toString'])).toMatch(/GMT\+0900 \(.+\)$/);
  expect(result.values['about:blank child frame']).toEqual(['Asia/Tokyo', 'ja-JP']);

  // Explicit DIRECT domains keep the real identity. Read the baseline from an extension page, where injection never runs.
  const realZone = await extensionPage.evaluate(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const realLanguage = await extensionPage.evaluate(() => navigator.language);
  const excluded = await check(page, 'www.real.test');
  expect(excluded.values['Intl default time zone']).toBe(realZone);
  expect(excluded.values['navigator.language']).toBe(realLanguage);

  // New pages see the real identity after switching to direct mode.
  await rpc('setMode', { mode: 'direct' });
  await expect.poll(async () => (await rpc<IdentityView>('getIdentity', {})).applied).toBeNull();
  const direct = await check(page, 'www.check.test');
  expect(direct.values['Intl default time zone']).toBe(realZone);
  expect(direct.values['navigator.language']).toBe(realLanguage);
  expect(failures(direct)).toEqual([]);
  await page.close();
});

test('Frames and popups show the changed identity before their page loads', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'windows', text: PROFILE });
  await enableIdentity(rpc);
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).applied?.timezone)
    .toBe('Asia/Tokyo');
  const page = await context.newPage();
  const windows = async (host: string) => {
    await check(page, host);
    return page.evaluate<Record<string, [string, string]>>(READ_WINDOWS);
  };
  const exit = ['Asia/Tokyo,-540,ja-JP', 'Asia/Tokyo,-540,ja-JP'];
  expect(await windows('www.check.test')).toEqual({
    src: exit,
    contentDocument: exit,
    srcdoc: exit,
    object: exit,
    open: exit,
  });

  // A frame with a direct site gets its own window and keeps the actual values.
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const before = await page.evaluate((src) => {
    const frame = Object.assign(document.createElement('iframe'), { src, name: 'direct' });
    document.body.append(frame);
    const view = frame.contentWindow as unknown as typeof globalThis;
    const loaded = new Promise((resolve) => frame.addEventListener('load', resolve));
    const first = view.Intl.DateTimeFormat().resolvedOptions().timeZone;
    return loaded.then(() => first);
  }, `http://www.real.test:${PORTS.origin}/check`);
  expect(before).toBe('Asia/Tokyo');
  const inFrame = await page.frame('direct')!.evaluate(zone);

  // An empty popup keeps working after the page that prepared it is gone.
  const opened = context.waitForEvent('page');
  await page.evaluate(() => void window.open('about:blank'));
  const popup = await opened;
  const real = await windows('www.real.test');
  expect(new Set(Object.values(real).flat()).size).toBe(1);
  expect(real.src![0]).toMatch(new RegExp(`^${inFrame},`));
  expect(real.src![0]).not.toBe(exit[0]);
  expect(await popup.evaluate(zone)).toBe('Asia/Tokyo');
  expect(await popup.evaluate(() => new Date(0).getHours())).toBe(9);
  await popup.close();
  await page.close();
});

test('WebRTC blocks non-proxied UDP when proxied, restores browser control in direct mode and can hide the API', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'webrtc', text: PROFILE });
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).webrtc)
    .toMatchObject({ value: 'disable_non_proxied_udp', control: 'controlled_by_this_extension' });

  await rpc('setMode', { mode: 'direct' });
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).webrtc.control)
    .toBe('controllable_by_this_extension');

  await rpc('setMode', { mode: 'rule' });
  const settings = await rpc<Settings>('getSettings');
  await rpc('updateSettings', { patch: { webrtc: { ...settings.webrtc, hideApi: true } } });
  await expect
    .poll(async () => {
      const page = await context.newPage();
      const result = await check(page, 'www.check.test');
      await page.close();
      return result.values.RTCPeerConnection;
    })
    .toBe('undefined');
});

test('WebRTC sends no UDP around the proxy, and works again in direct mode', async ({
  context,
  rpc,
  network,
}) => {
  await rpc('addLocalProfile', { name: 'webrtc', text: PROFILE });
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).webrtc.value)
    .toBe('disable_non_proxied_udp');
  const page = await context.newPage();
  const gather = async () => {
    network.stun.packets = 0;
    await page.goto(`http://www.check.test:${PORTS.origin}/check`);
    const candidates = await page.evaluate<string[]>(`${GATHER_CANDIDATES}(${PORTS.stun})`);
    return { candidates, packets: network.stun.packets };
  };
  expect(await gather()).toEqual({ candidates: [], packets: 0 });

  // The same page reaches the server directly, so the result above is not an accident.
  await rpc('setMode', { mode: 'direct' });
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).webrtc.desired)
    .toBeNull();
  const direct = await gather();
  expect(direct.packets).toBeGreaterThan(0);
  expect(direct.candidates.join('\n')).toMatch(/typ srflx/);
  await page.close();
});

test('Only sites that connect directly keep their real values, whatever the rules say', async ({
  context,
  rpc,
  extensionPage,
}) => {
  await rpc('addLocalProfile', {
    name: 'direct sites',
    text: `
proxies:
  - { name: "${JP_NODE}", type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: Proxy selection, type: select, proxies: ["${JP_NODE}"] }
  - { name: Domestic, type: select, proxies: [DIRECT, "${JP_NODE}"] }
rules:
  - DOMAIN-SUFFIX,shop.area.test,Proxy selection
  - DOMAIN-SUFFIX,area.test,DIRECT
  - DOMAIN-SUFFIX,home.test,Domestic
  - MATCH,Proxy selection
`,
  });
  await enableIdentity(rpc);
  const real = await extensionPage.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const page = await context.newPage();
  const seen = async (host: string) => {
    const { values } = await check(page, host);
    return [values['Intl default time zone'], values['Accept-Language'] === 'ja-JP,ja;q=0.9'];
  };
  const exit = ['Asia/Tokyo', true];
  const own = [real, false];

  await expect.poll(() => seen('www.check.test')).toEqual(exit);
  expect(await seen('www.area.test')).toEqual(own);
  // A group that currently connects directly counts too.
  expect(await seen('www.home.test')).toEqual(own);
  // An earlier rule sends this part of the direct domain through the proxy.
  expect(await seen('www.shop.area.test')).toEqual(exit);

  // The user sends the whole site through the proxy. The open page still knows the real values.
  const reloadNeeded = async () =>
    (await rpc<IdentityView>('getIdentity', { activeTab: true })).reloadNeeded;
  await seen('www.area.test');
  await expect.poll(reloadNeeded).toBe(false);
  await rpc('setSiteRule', { domain: 'area.test', action: 'proxy' });
  expect(await reloadNeeded()).toBe(true);
  await expect.poll(() => seen('www.area.test')).toEqual(exit);
  await expect.poll(reloadNeeded).toBe(false);
  await rpc('setSiteRule', { domain: 'area.test', action: null });
  await expect.poll(() => seen('www.area.test')).toEqual(own);

  await rpc('selectProxy', { group: 'Domestic', proxy: JP_NODE });
  await expect.poll(() => seen('www.home.test')).toEqual(exit);

  // Global mode ignores the rules.
  await rpc('setMode', { mode: 'global' });
  await expect.poll(() => seen('www.area.test')).toEqual(exit);
  await page.close();
});

test('Exact host routes keep headers and page values separate from subdomains', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', {
    name: 'exact hosts',
    text: `
proxies:
  - { name: "${JP_NODE}", type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: Proxy selection, type: select, proxies: ["${JP_NODE}"] }
  - { name: Domestic, type: select, proxies: [DIRECT, "${JP_NODE}"] }
rules:
  - DOMAIN,exact.test,Domestic
  - DOMAIN,only.area.test,Proxy selection
  - DOMAIN-SUFFIX,area.test,DIRECT
  - MATCH,Proxy selection
`,
  });
  const page = await context.newPage();
  const seen = async (host: string) => {
    const response = await page.goto(`http://${host}:${PORTS.origin}/check`);
    const { values } = await page.evaluate(
      () => (window as unknown as { phCheckReady: Promise<CheckResult> }).phCheckReady,
    );
    return [
      response?.headers()['x-ph-route'],
      values['Intl default time zone'],
      values['navigator.language'],
      values['Accept-Language'],
    ];
  };
  const own = await seen('exact.test');
  expect(own[0]).toBe('direct');
  await enableIdentity(rpc);
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).applied?.timezone)
    .toBe('Asia/Tokyo');
  const exit = ['http-a', 'Asia/Tokyo', 'ja-JP', 'ja-JP,ja;q=0.9'];
  expect(await seen('exact.test')).toEqual(own);
  expect(await seen('www.exact.test')).toEqual(exit);
  expect(await seen('only.area.test')).toEqual(exit);
  expect(await seen('www.only.area.test')).toEqual(own);

  // The old header exception must be removed even if its previous target stays in the profile.
  await rpc('selectProxy', { group: 'Domestic', proxy: JP_NODE });
  await expect.poll(() => seen('exact.test')).toEqual(exit);
  await page.close();
});

test('A pasted URL in the excluded sites excludes that site and keeps every other site covered', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'exclude', text: PROFILE });
  await enableIdentity(rpc);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#identity`);
  const box = options.getByTestId('identity-exclude');
  await box.fill('https://www.skip.test/login\nnot a site');
  await options.getByTestId('identity-save').click();
  await expect(options.getByTestId('identity-save-state')).toHaveText('Saved');

  const page = await context.newPage();
  const zone = async (host: string) =>
    (await check(page, host)).values['Intl default time zone'] as string;
  await expect.poll(() => zone('www.check.test')).toBe('Asia/Tokyo');
  expect(await zone('www.skip.test')).not.toBe('Asia/Tokyo');

  await expect(box).toHaveValue('www.skip.test\nnot a site');
  await expect(options.getByTestId('identity-exclude-problems')).toContainText('Line 2');
  await page.close();
  await options.close();
});

test('Limited site access keeps the proxy working, stops the identity claim and offers to restore it', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'access', text: PROFILE });
  await enableIdentity(rpc);
  const page = await context.newPage();
  const zone = async () =>
    (await check(page, 'www.check.test')).values['Intl default time zone'] as string;
  await expect.poll(zone).toBe('Asia/Tokyo');

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#identity`);
  const summary = options.getByTestId('identity-summary');
  await expect(summary).toContainText('Asia/Tokyo');

  await setHostAccess(context, extensionId, 'ON_CLICK');
  const banner = options.getByTestId('site-access');
  await expect(banner).toContainText('your real time zone and language');
  await expect(summary).not.toContainText('Asia/Tokyo');
  expect(await zone()).not.toBe('Asia/Tokyo');
  await page.goto(`http://www.check.test:${PORTS.origin}/echo`);
  expect(JSON.parse((await page.textContent('body')) ?? '{}')).toMatchObject({ route: 'http-a' });

  // Record the request instead of showing the browser's dialog, which tests cannot answer.
  await options.evaluate(() => {
    chrome.permissions.request = (wanted: chrome.permissions.Permissions) => {
      document.title = JSON.stringify(wanted);
      return Promise.resolve(false);
    };
  });
  await banner.getByRole('button', { name: 'Allow access' }).click();
  await expect(options).toHaveTitle('{"origins":["<all_urls>"]}');

  await setHostAccess(context, extensionId, 'ON_ALL_SITES');
  await expect(banner).toBeHidden();
  await expect(summary).toContainText('Asia/Tokyo');
  await expect.poll(zone).toBe('Asia/Tokyo');
  await options.close();
  await page.close();
});

test('Identity changes prompt open tabs to reload and leave excluded sites unchanged', async ({
  context,
  rpc,
  extensionPage,
}) => {
  await rpc('addLocalProfile', { name: 'reload', text: PROFILE });
  const page = await context.newPage();
  await page.goto(`http://www.check.test:${PORTS.origin}/check`);
  await page.bringToFront();

  await enableIdentity(rpc, { exclude: ['skip.test'] });
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', { activeTab: true })).reloadNeeded)
    .toBe(true);
  await page.reload();
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', { activeTab: true })).reloadNeeded)
    .toBe(false);
  const spoofed = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(spoofed).toBe('Asia/Tokyo');

  const realZone = await extensionPage.evaluate(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const skipped = await check(page, 'www.skip.test');
  expect(skipped.values['Intl default time zone']).toBe(realZone);
  await page.close();
});

test('Choosing a proxy in another country from the popup changes the identity after a reload', async ({
  context,
  extensionId,
  rpc,
}) => {
  const text = `
proxies:
  - { name: JP Tokyo, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
  - { name: US New York, type: socks5, server: 127.0.0.1, port: ${PORTS.socks} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [JP Tokyo, US New York] }
rules:
  - MATCH,PROXY
`;
  await rpc('addLocalProfile', { name: 'regions', text });
  await enableIdentity(rpc);
  const site = await context.newPage();
  const seen = () =>
    site.evaluate(async () => {
      const answer = await fetch('/echo').then((r) => r.json() as Promise<{ route: string }>);
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return { route: answer.route, zone, language: navigator.language };
    });
  await expect
    .poll(async () => (await rpc<IdentityView>('getIdentity', {})).applied?.timezone)
    .toBe('Asia/Tokyo');
  await site.goto(`http://www.region.test:${PORTS.origin}/check`);
  expect(await seen()).toEqual({ route: 'http-a', zone: 'Asia/Tokyo', language: 'ja-JP' });

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 384, height: 600 });
  await site.bringToFront();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const tile = popup.getByTestId('popup-identity');
  await expect(tile).toContainText('Asia/Tokyo');
  await expect(popup.getByTestId('popup-reload')).toBeHidden();
  await popup.locator('[data-member="US New York"]').click();
  await expect(popup.locator('header.hero')).toContainText('US New York');
  await expect(tile).toContainText('America/New_York');

  // The open page mixes the new exit with the old identity until it reloads, so the popup offers that.
  expect(await seen()).toEqual({ route: 'socks', zone: 'Asia/Tokyo', language: 'ja-JP' });
  // The popup reloads the page and closes itself.
  const done = Promise.all([site.waitForEvent('load'), popup.waitForEvent('close')]);
  await popup.getByTestId('popup-reload').getByRole('button').click();
  await done;
  expect(await seen()).toEqual({ route: 'socks', zone: 'America/New_York', language: 'en-US' });
  expect(await rpc<IdentityView>('getIdentity', { activeTab: true })).toMatchObject({
    applied: { timezone: 'America/New_York' },
    reloadNeeded: false,
  });
  await site.close();
});
