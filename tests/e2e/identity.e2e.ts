// M5 end-to-end tests cover proxy-based time zones and languages, consistency checks, Accept-Language, WebRTC policy and exclusions.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PORTS } from './servers/index.ts';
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
