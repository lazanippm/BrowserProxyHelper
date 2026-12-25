// M3 covers profile import, routing rules, proxy selection, site overrides, latency tests, global mode and shutdown.
// The local origin in tests/e2e/servers identifies each route by its source address. All traffic stays on loopback.
import type { Page } from '@playwright/test';
import { CREDENTIALS, PORTS } from './servers/index.ts';
import { expect, test, type RpcCaller } from './fixtures.ts';

const PROFILE = `
proxies:
  - { name: HTTPS auth, type: http, server: 127.0.0.1, port: ${PORTS.httpsAuth}, tls: true, username: ${CREDENTIALS.username}, password: ${CREDENTIALS.password} }
  - { name: HTTP, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
  - { name: SOCKS, type: socks5, server: 127.0.0.1, port: ${PORTS.socks} }
  - { name: VMESS, type: vmess, server: 127.0.0.1, port: 1, uuid: x, alterId: 0, cipher: auto }
proxy-groups:
  - { name: PROXY, type: select, url: 'http://cp.test:${PORTS.origin}/generate_204', proxies: [HTTPS auth, HTTP, SOCKS, VMESS, DIRECT] }
rules:
  - DOMAIN-SUFFIX,proxied.test,PROXY
  - DOMAIN-SUFFIX,blocked.test,REJECT
  - MATCH,DIRECT
`;

async function routeOf(page: Page, host: string, path = '/echo'): Promise<string> {
  const response = await page.goto(`http://${host}:${PORTS.origin}${path}?t=${Date.now()}`);
  expect(response?.ok()).toBe(true);
  return (JSON.parse((await page.textContent('body')) ?? '{}') as { route: string }).route;
}

async function setup(rpc: RpcCaller) {
  await rpc('addLocalProfile', { name: 'Test profile', text: PROFILE });
  const status = await rpc<{ profile: { name: string }; counts: { usable: number } }>('getStatus');
  expect(status.profile.name).toBe('Test profile');
  expect(status.counts.usable).toBe(3);
}

test('Routing rules use the authenticated HTTPS proxy, connect directly or block requests with REJECT', async ({
  context,
  rpc,
  network,
}) => {
  await setup(rpc);
  const page = await context.newPage();
  expect(await routeOf(page, 'www.proxied.test')).toBe('https-auth');
  expect(await routeOf(page, 'other.test')).toBe('direct');
  await expect(page.goto(`http://ad.blocked.test:${PORTS.origin}/`)).rejects.toThrow(
    /ERR_PROXY_CONNECTION_FAILED/,
  );
  expect(network.httpsAuth.stats.challenges).toBeGreaterThan(0);
  await page.close();
});

test('Users can switch proxies, override site rules and inspect matches', async ({
  context,
  rpc,
}) => {
  await setup(rpc);
  const page = await context.newPage();
  await rpc('selectProxy', { group: 'PROXY', proxy: 'SOCKS' });
  expect(await routeOf(page, 'a.proxied.test')).toBe('socks');

  // Users cannot select a proxy type the browser does not support.
  await expect(rpc('selectProxy', { group: 'PROXY', proxy: 'VMESS' })).rejects.toThrow(
    /不可用|cannot be used/,
  );

  await rpc('setSiteRule', { domain: 'proxied.test', action: 'direct' });
  expect(await routeOf(page, 'b.proxied.test')).toBe('direct');
  const explanation = await rpc<{ kind: string; rule: string; origin: string }>('explain', {
    url: 'https://b.proxied.test/',
  });
  expect(explanation).toMatchObject({
    kind: 'rule',
    rule: 'DOMAIN-SUFFIX,proxied.test,DIRECT',
    origin: 'site',
  });

  await rpc('setSiteRule', { domain: 'proxied.test', action: null });
  expect(await routeOf(page, 'c.proxied.test')).toBe('socks');
  await page.close();
});

test('Latency tests report delays for working proxies and flag unavailable or unsupported proxies', async ({
  rpc,
}) => {
  await setup(rpc);
  const status = await rpc<{
    groups: Array<{
      name: string;
      members: Array<{ name: string; delay?: number | null; usable: boolean }>;
    }>;
  }>('testGroup', { group: 'PROXY' });
  const members = Object.fromEntries(
    status.groups.find((g) => g.name === 'PROXY')!.members.map((m) => [m.name, m]),
  );
  expect(members['HTTP']?.delay).toBeGreaterThan(0);
  expect(members['HTTPS auth']?.delay).toBeGreaterThan(0);
  expect(members['SOCKS']?.delay).toBeGreaterThan(0);
  expect(members['VMESS']?.usable).toBe(false);
});

test('Global and direct modes work before disabling the extension', async ({ context, rpc }) => {
  await setup(rpc);
  const page = await context.newPage();
  await rpc('setMode', { mode: 'global' });
  await rpc('selectProxy', { group: 'GLOBAL', proxy: 'HTTP' });
  expect(await routeOf(page, 'anything.test')).toBe('http-a');
  await rpc('setMode', { mode: 'direct' });
  expect(await routeOf(page, 'www.proxied.test')).toBe('direct');
  const off = await rpc<{ enabled: boolean; control: string }>('setEnabled', { enabled: false });
  expect(off.enabled).toBe(false);
  expect(off.control).not.toBe('controlled_by_this_extension');
  await page.close();
});

test('The popup shows the primary group and allows proxy selection', async ({
  context,
  extensionId,
  rpc,
}) => {
  await setup(rpc);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const group = popup.getByTestId('group-PROXY');
  await expect(group).toBeVisible();
  await expect(group.locator('[data-member="VMESS"]')).toHaveClass(/unusable/);
  await group.locator('[data-member="HTTP"]').click();
  await expect(group.locator('[data-member="HTTP"]')).toHaveClass(/active/);
  const status = await rpc<{ groups: Array<{ name: string; now: string }> }>('getStatus');
  expect(status.groups.find((g) => g.name === 'PROXY')?.now).toBe('HTTP');
  await popup.close();
});
