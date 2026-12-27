// Private windows. Browsers keep extensions out of them until the user allows it on the extension's page.
import type { Page } from '@playwright/test';
import type {
  LogEntryView,
  SiteView,
  StatusView,
} from '../../packages/extension/src/messaging/contract.ts';
import { PORTS } from './servers/index.ts';
import { expect, test } from './fixtures.ts';

const PROFILE = `
proxies:
  - { name: Work, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Work, DIRECT] }
rules:
  - MATCH,PROXY
`;

test('Private windows skip the proxy until allowed, and every page says where they connect', async ({
  context,
  extensionId,
  rpc,
  network,
}) => {
  await rpc('addLocalProfile', { name: 'private', text: PROFILE });
  const browser = await context.newPage();
  await browser.goto('chrome://extensions/');
  // Chrome for Testing disables reloaded unpacked extensions unless the temporary profile
  // has developer mode enabled. Edge uses a different management page.
  if (browser.url().startsWith('chrome://')) {
    const developer = browser.locator('cr-toggle#devMode');
    await developer.waitFor();
    if (!(await developer.evaluate((toggle) => (toggle as HTMLInputElement).checked)))
      await developer.click();
  }
  /** Open a private window and return the route its page took. */
  const open = async (host: string) => {
    // chrome.windows belongs to extension pages and is unavailable on chrome://extensions.
    await options.evaluate(
      (url) => chrome.windows.create({ incognito: true, url }),
      `http://${host}:${PORTS.origin}/echo`,
    );
    const visit = () => network.origin.log.find((request) => request.host.startsWith(host));
    await expect.poll(visit).toBeTruthy();
    return visit()!.route;
  };
  const openOptions = async (section: string) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html#${section}`);
    return page;
  };
  const call = async <T>(page: Page, method: string, params: unknown = {}) => {
    const reply = await page.evaluate<{ result: T }, readonly [string, unknown]>(
      ([m, p]) => chrome.runtime.sendMessage({ kind: 'ph-rpc', method: m, params: p }),
      [method, params],
    );
    return reply.result;
  };

  let options = await openOptions('settings');
  const warning = options.getByTestId('setting-private-off');
  await expect(warning).toContainText('do not use your proxies');
  expect(await open('kept-out.test')).toBe('direct');
  await warning.getByRole('button').click();
  const urls = () => context.pages().map((page) => page.url());
  await expect.poll(urls).toContainEqual(expect.stringContaining(`extensions/?id=${extensionId}`));

  // The browser restarts the extension and closes its pages.
  await browser.evaluate(
    (id) =>
      new Promise<void>((resolve) => {
        type Update = (update: object, done: () => void) => void;
        const api = chrome as unknown as {
          developerPrivate: { updateExtensionConfiguration: Update };
        };
        api.developerPrivate.updateExtensionConfiguration(
          { extensionId: id, incognitoAccess: true },
          resolve,
        );
      }),
    extensionId,
  );
  await expect(async () => {
    options = await openOptions('settings');
    await expect(options.getByTestId('setting-private')).toHaveValue('same', { timeout: 2000 });
  }).toPass();
  await expect(options.getByTestId('setting-private-off')).toHaveCount(0);
  expect((await call<StatusView>(options, 'getStatus')).privateWindows).toBe('same');
  expect(await open('allowed.test')).toBe('http-a');

  await options.getByTestId('setting-private').selectOption('direct');
  await options.getByTestId('settings-save').click();
  await expect
    .poll(async () => (await call<StatusView>(options, 'getStatus')).privateWindows)
    .toBe('direct');
  expect(await open('around.test')).toBe('direct');

  // The new window is in front, so the extension describes its page once the address is committed.
  await expect
    .poll(() => call<SiteView>(options, 'getSite'))
    .toMatchObject({
      host: 'around.test',
      explanation: { kind: 'private', pac: 'DIRECT' },
    });

  // The log is open to anyone at this computer, so it leaves private windows out.
  const normal = await context.newPage();
  await normal.goto(`http://normal.test:${PORTS.origin}/echo`);
  const hosts = async () =>
    new Set((await call<LogEntryView[]>(options, 'getLog')).map((entry) => entry.host));
  await expect.poll(hosts).toEqual(new Set(['normal.test']));
  await browser.close();
});
