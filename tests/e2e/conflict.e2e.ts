// A second proxy extension takes control of the browser and gives it back.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CREDENTIALS, PORTS } from './servers/index.ts';
import { expect, test } from './fixtures.ts';

const RIVAL_DIR = fileURLToPath(new URL('./rival-extension', import.meta.url));
const { key } = JSON.parse(readFileSync(`${RIVAL_DIR}/manifest.json`, 'utf8')) as { key: string };
/** Browsers derive the ID from the manifest key and write it with the letters a to p. */
const RIVAL_ID = createHash('sha256')
  .update(Buffer.from(key, 'base64'))
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));

const PROFILE = `
proxies:
  - { name: Work, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Work, DIRECT] }
rules:
  - MATCH,PROXY
`;

test.use({ companionDirs: [RIVAL_DIR] });

test('A login for a proxy that ProxyHelper does not control is left to its owner', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'login', text: PROFILE });
  const rival = await context.newPage();
  await rival.goto(`chrome-extension://${RIVAL_ID}/page.html`);
  await rival.evaluate(
    async ({ port, credentials }) => {
      chrome.webRequest.onAuthRequired.addListener(
        (_details, reply) => {
          reply?.({ authCredentials: credentials });
          return undefined;
        },
        { urls: ['<all_urls>'] },
        ['asyncBlocking'],
      );
      const singleProxy = { scheme: 'http' as const, host: '127.0.0.1', port };
      await chrome.proxy.settings.set({
        value: { mode: 'fixed_servers', rules: { singleProxy } },
      });
    },
    { port: PORTS.httpAuth, credentials: { ...CREDENTIALS } },
  );
  const site = await context.newPage();
  const route = async (host: string) => {
    await site.goto(`http://${host}:${PORTS.origin}/echo`);
    return (JSON.parse((await site.textContent('body')) ?? '{}') as { route: string }).route;
  };
  // The browser remembers an accepted login, so ask for the worst case first.
  await rpc('setEnabled', { enabled: false });
  expect(await route('off.test')).toBe('http-auth');
  await rpc('setEnabled', { enabled: true });
  expect(await route('on.test')).toBe('http-auth');
  await site.close();
  await rival.close();
});

test('The popup explains a competing extension and recovers when it lets go', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'conflict', text: PROFILE });
  const site = await context.newPage();
  const route = async () => {
    await site.goto(`http://www.conflict.test:${PORTS.origin}/echo`);
    return (JSON.parse((await site.textContent('body')) ?? '{}') as { route: string }).route;
  };
  await expect.poll(route).toBe('http-a');

  const rival = await context.newPage();
  await rival.goto(`chrome-extension://${RIVAL_ID}/page.html`);
  await rival.evaluate(() => chrome.proxy.settings.set({ value: { mode: 'direct' } }));
  await expect.poll(route).toBe('direct');

  await site.bringToFront();
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 384, height: 600 });
  await site.bringToFront();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const banners = popup.getByTestId('banners');
  await expect(banners).toContainText('Another extension controls the proxy settings');
  await expect(popup.locator('header.hero')).toContainText('Not active');
  await expect(popup.getByTestId('site-exit')).toHaveText(
    'ProxyHelper is not routing this site right now.',
  );
  const opening = context.waitForEvent('page');
  await banners.getByRole('button', { name: 'Manage extensions' }).click();
  expect((await opening).url()).toMatch(/^(chrome|edge):\/\/extensions/);

  // Turning ProxyHelper off makes the conflict harmless, but the browser does not use system settings.
  await site.bringToFront();
  await popup.getByTestId('power').click();
  await expect(banners).toBeEmpty();
  await expect(popup.getByRole('main')).toContainText('Another extension sets the proxy');
  await popup.getByTestId('power').click();
  await expect(banners).toContainText('Another extension controls the proxy settings');

  await rival.evaluate(() => chrome.proxy.settings.clear({}));
  await expect(banners).toBeEmpty();
  await expect(popup.locator('header.hero')).toContainText('Work');
  await expect(popup.getByTestId('site-exit')).toHaveText('Through PROXY → Work');
  await expect.poll(route).toBe('http-a');
  await popup.close();
  await rival.close();
  await site.close();
});
