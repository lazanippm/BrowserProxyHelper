// M3 requires the MV3 service worker to restore its state from storage whenever the browser restarts it.
import { CREDENTIALS, PORTS } from './servers/index.ts';
import { expect, test } from './fixtures.ts';

const PROFILE = `
proxies:
  - { name: A, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
  - { name: B, type: http, server: 127.0.0.1, port: ${PORTS.httpAuth}, username: ${CREDENTIALS.username}, password: ${CREDENTIALS.password} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [A, B] }
rules:
  - DOMAIN-SUFFIX,via.test,PROXY
  - MATCH,DIRECT
`;

interface Status {
  profile: { name: string };
  mode: string;
  groups: Array<{ name: string; now: string | null }>;
}

test('The service worker restores the profile, selection, credentials and routes after a restart', async ({
  context,
  rpc,
  extensionId,
}) => {
  await rpc('addLocalProfile', { name: 'lifecycle', text: PROFILE });
  await rpc('selectProxy', { group: 'PROXY', proxy: 'B' });
  const page = await context.newPage();
  const route = async (query: string) => {
    await page.goto(`http://www.via.test:${PORTS.origin}/echo?${query}`);
    return (JSON.parse((await page.textContent('body')) ?? '{}') as { route: string }).route;
  };
  expect(await route('before')).toBe('http-auth');

  // Simulate worker eviction. ServiceWorker.stopAllWorkers also closes pages in Edge,
  // so close only the worker target via a browser-level CDP session.
  const browser = context.browser();
  if (!browser) throw new Error('Browser object unavailable');
  const cdp = await browser.newBrowserCDPSession();
  const workerTargets = async () =>
    (
      (await cdp.send('Target.getTargets')) as {
        targetInfos: Array<{ targetId: string; type: string; url: string }>;
      }
    ).targetInfos.filter((t) => t.type === 'service_worker' && t.url.includes(extensionId));
  const [target] = await workerTargets();
  expect(target).toBeDefined();
  await cdp.send('Target.closeTarget', { targetId: target!.targetId });
  await expect.poll(async () => (await workerTargets()).length).toBe(0);

  // The browser runs PAC rules while the worker sleeps and wakes it for authentication.
  expect(await route('after-stop')).toBe('http-auth');

  // A UI request wakes the worker, which restores state from storage.
  const status = await rpc<Status>('getStatus');
  expect(status.profile.name).toBe('lifecycle');
  expect(status.mode).toBe('rule');
  expect(status.groups.find((g) => g.name === 'PROXY')?.now).toBe('B');
  await page.close();
});

test('A routing script the browser cannot run blocks traffic and is reported', async ({
  context,
  extensionId,
  extensionPage,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'broken', text: PROFILE });
  const data = 'function FindProxyForURL() { throw new Error("broken on purpose"); }';
  await extensionPage.evaluate(
    (script) =>
      chrome.proxy.settings.set({
        value: { mode: 'pac_script', pacScript: { data: script, mandatory: true } },
      }),
    data,
  );
  const page = await context.newPage();
  await expect(page.goto(`http://www.broken.test:${PORTS.origin}/echo`)).rejects.toThrow('ERR_');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByTestId('banners')).toContainText('ERR_PAC_SCRIPT_FAILED');
  await expect(popup.locator('header.hero')).toContainText('Not active');
  await popup.close();
  await page.close();
});

// The rpc fixture sends a message from an extension page. Avoid the serviceWorker fixture because it keeps the old worker handle.
