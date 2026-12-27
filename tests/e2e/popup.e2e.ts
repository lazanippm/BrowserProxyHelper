// Popup journeys cover first use, keyboard selection and route explanations for a real site.
import type { BrowserContext, Page } from '@playwright/test';
import { PORTS } from './servers/index.ts';
import { expect, test } from './fixtures.ts';

const NAMES = Array.from({ length: 30 }, (_, i) => `Node ${i + 1}`);
const PROFILE = `
proxies:
${NAMES.map((name) => `  - { name: ${name}, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }`).join('\n')}
proxy-groups:
  - { name: PROXY, type: select, proxies: [${NAMES.join(', ')}, DIRECT] }
rules:
  - DOMAIN-SUFFIX,listed.test,PROXY
  - MATCH,DIRECT
`;

/** Load the popup in a background tab, because it describes the active tab. */
async function openPopup(context: BrowserContext, id: string, site: Page): Promise<Page> {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 384, height: 600 });
  await site.bringToFront();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await expect(popup.getByTestId('site-panel')).toContainText(new URL(site.url()).hostname);
  return popup;
}

async function routeOf(page: Page, host: string): Promise<string> {
  await page.goto(`http://${host}:${PORTS.origin}/echo`);
  return (JSON.parse((await page.textContent('body')) ?? '{}') as { route: string }).route;
}

test('From a clean profile, the popup leads to a working proxy without a subscription', async ({
  context,
  extensionId,
}) => {
  const site = await context.newPage();
  expect(await routeOf(site, 'www.first.test')).toBe('direct');
  const popup = await openPopup(context, extensionId, site);
  await expect(popup.getByTestId('popup-start')).toBeVisible();
  await expect(popup.getByTestId('banners')).toBeEmpty();
  const opening = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Add a proxy' }).click();
  const options = await opening;
  await options.getByTestId('manual-server').fill(`127.0.0.1:${PORTS.httpA}`);
  await options.getByTestId('manual-server').press('Enter');
  await expect(options.getByTestId('proxies-notice')).toContainText('is the current exit');

  await expect(popup.getByTestId('popup-start')).toHaveCount(0);
  await site.bringToFront();
  await popup.locator('[data-mode="global"]').click();
  await expect(popup.getByTestId('site-exit')).toContainText(`127.0.0.1:${PORTS.httpA}`);
  expect(await routeOf(site, 'www.first.test')).toBe('http-a');
  await popup.close();
  await options.close();
});

test('The keyboard can search a long list and select a proxy', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'Long list', text: PROFILE });
  const site = await context.newPage();
  await routeOf(site, 'www.listed.test');
  let popup = await openPopup(context, extensionId, site);
  const list = () => popup.getByRole('listbox', { name: 'PROXY' });
  const selected = () => list().getByRole('option', { selected: true });
  await expect(selected()).toContainText('Node 1');

  // One Tab stop holds the whole list. Moving through it changes nothing until Enter.
  await selected().focus();
  await popup.keyboard.press('ArrowDown');
  await popup.keyboard.press('ArrowDown');
  await expect(popup.locator('[data-member="Node 3"]')).toBeFocused();
  await expect(selected()).toContainText('Node 1');
  await popup.keyboard.press('Enter');
  await expect(selected()).toContainText('Node 3');
  await expect(popup.locator('[data-member="Node 3"]')).toBeFocused();

  await popup.getByTestId('group-filter').fill('node 27');
  await expect(list().getByRole('option')).toHaveCount(1);
  await popup.keyboard.press('ArrowDown');
  await popup.keyboard.press('Space');
  await expect(selected()).toContainText('Node 27');
  await popup.close();

  // Reopening shows the saved choice without scrolling by hand.
  popup = await openPopup(context, extensionId, site);
  await expect(selected()).toContainText('Node 27');
  await expect(selected()).toBeInViewport();

  // The list gives way to other parts, because browsers cut the popup off at 600px.
  await popup.getByTestId('site-direct').click();
  await expect(popup.getByTestId('site-temporary')).toBeInViewport({ ratio: 1 });
  const height = () => popup.evaluate(() => document.documentElement.scrollHeight);
  expect(await height()).toBe(600);
  await expect(selected()).toBeInViewport({ ratio: 1 });
  await popup.close();
});

test('The popup lists domains that failed on the page and can reroute them', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', {
    name: 'Problems',
    text: `
proxies:
  - { name: Broken, type: http, server: 127.0.0.1, port: ${PORTS.dead} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Broken] }
rules:
  - DOMAIN-SUFFIX,ads.test,REJECT
  - DOMAIN-SUFFIX,far.test,PROXY
  - MATCH,DIRECT
`,
  });
  const site = await context.newPage();
  const visit = async () => {
    await routeOf(site, 'www.page.test');
    return site.evaluate(
      (port) =>
        Promise.all(
          ['cdn.far.test', 'img.far.test', 'x.ads.test'].map((host) =>
            fetch(`http://${host}:${port}/echo`, { mode: 'no-cors' }).then(
              () => true,
              () => false,
            ),
          ),
        ),
      PORTS.origin,
    );
  };
  expect(await visit()).toEqual([false, false, false]);

  let popup = await openPopup(context, extensionId, site);
  await expect(popup.getByTestId('site-failures')).toHaveText('Failed requests on this page · 2');
  await expect(popup.getByTestId('site-blocked')).toHaveText('Blocked by rules · 1');
  await popup.getByTestId('site-failures').click();
  // The hint is about the failure, not about the advert that a rule blocked later.
  await expect(popup.getByTestId('site-hint')).toContainText(
    `Cannot reach 127.0.0.1:${PORTS.dead}`,
  );
  const rows = popup.getByTestId('site-problems').getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('far.test');
  await expect(rows.first()).toContainText('2 failed · Through PROXY → Broken');
  await expect(rows.last()).toContainText('1 blocked by a rule');

  await expect(popup.getByTestId('popup-reload')).toHaveCount(0);
  const route = popup.getByLabel('Route for far.test and its subdomains');
  await route.selectOption('Always direct');
  await expect(popup.getByTestId('popup-reload')).toContainText('Reload to apply the new route');
  await expect(route).toHaveValue('direct');
  expect(await visit()).toEqual([true, true, false]);
  await popup.close();

  popup = await openPopup(context, extensionId, site);
  await expect(popup.getByTestId('site-blocked')).toBeVisible();
  await expect(popup.getByTestId('site-failures')).toHaveCount(0);
  await expect(popup.getByTestId('site-hint')).toHaveCount(0);
  await popup.close();
});

test('Sorting by latency puts working nodes first and is remembered', async ({
  context,
  extensionId,
  rpc,
}) => {
  const servers: Array<[string, number]> = [
    ['Broken', PORTS.dead],
    ['One', PORTS.httpA],
    ['Two', PORTS.httpA],
    ['Three', PORTS.httpA],
  ];
  const names = servers.map(([name]) => name);
  await rpc('addLocalProfile', {
    name: 'Order',
    text: `
proxies:
${servers.map(([name, port]) => `  - { name: ${name}, type: http, server: 127.0.0.1, port: ${port} }`).join('\n')}
proxy-groups:
  - { name: PROXY, type: select, url: 'http://cp.test:${PORTS.origin}/generate_204', proxies: [${names.join(', ')}, DIRECT] }
rules: ['MATCH,DIRECT']
`,
  });
  const site = await context.newPage();
  await routeOf(site, 'www.site.test');
  let popup = await openPopup(context, extensionId, site);
  const rows = () => popup.getByRole('listbox', { name: 'PROXY' }).getByRole('option');
  const order = () =>
    rows().evaluateAll((all) => all.map((row) => row.getAttribute('data-member')));
  await popup.getByTestId('group-test').click();
  await expect(rows().filter({ hasText: / ms$/ })).toHaveCount(3);
  expect(await order()).toEqual([...names, 'DIRECT']);

  const sort = () => popup.getByRole('button', { name: 'Sort by latency' });
  await sort().click();
  await expect(sort()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await order()).slice(-2)).toEqual(['Broken', 'DIRECT']);
  const delays = (await rows().filter({ hasText: / ms$/ }).allTextContents()).map((text) =>
    Number(/(\d+) ms$/.exec(text.trim())![1]),
  );
  expect(delays).toEqual([...delays].sort((a, b) => a - b));
  // The order is a view. The selection stays.
  await expect(rows().and(popup.locator('[aria-selected="true"]'))).toContainText('Broken');
  await popup.close();

  popup = await openPopup(context, extensionId, site);
  await expect(sort()).toHaveAttribute('aria-pressed', 'true');
  expect((await order()).slice(-2)).toEqual(['Broken', 'DIRECT']);
  await sort().click();
  await expect.poll(order).toEqual([...names, 'DIRECT']);
  await popup.close();
});

test('The popup explains the route in every mode and a site exception can be undone', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'Modes', text: PROFILE });
  const site = await context.newPage();
  expect(await routeOf(site, 'www.listed.test')).toBe('http-a');
  const popup = await openPopup(context, extensionId, site);
  const exit = popup.getByTestId('site-exit');
  const reason = popup.getByTestId('site-rule');
  await expect(exit).toHaveText('Through PROXY → Node 1');
  await expect(reason).toHaveText('Rule: listed.test and its subdomains');

  await popup.getByTestId('site-direct').click();
  await expect(exit).toHaveText('Connects directly');
  await expect(reason).toHaveText('Site rule: listed.test and its subdomains');
  expect(await routeOf(site, 'www.listed.test')).toBe('direct');
  await popup.locator('[data-mode="global"]').click();
  await expect(reason).toContainText('Global mode');
  await expect(popup.getByTestId('site-panel')).toContainText('take effect in Smart mode');
  await popup.locator('[data-mode="direct"]').click();
  await expect(exit).toHaveText('Connects directly');
  await popup.locator('[data-mode="rule"]').click();
  await popup.getByTestId('site-follow').click();
  await expect(exit).toHaveText('Through PROXY → Node 1');
  expect(await routeOf(site, 'www.listed.test')).toBe('http-a');

  // The next choices last for this browser session only.
  const temporary = popup.getByRole('checkbox', { name: 'Only until the browser closes' });
  await expect(temporary).toHaveCount(0);
  await popup.getByTestId('site-direct').click();
  await expect(temporary).not.toBeChecked();
  await temporary.click();
  await expect(temporary).toBeChecked();
  const rules = () => rpc<unknown>('getSiteRules');
  await expect.poll(rules).toEqual([{ domain: 'listed.test', action: 'direct', temporary: true }]);
  expect(await routeOf(site, 'www.listed.test')).toBe('direct');
  await popup.getByTestId('site-proxy').click();
  await expect(exit).toHaveText('Through PROXY → Node 1');
  await expect(temporary).toBeChecked();
  expect(await rules()).toEqual([{ domain: 'listed.test', action: 'proxy', temporary: true }]);
  const saved = await popup.evaluate(() => chrome.storage.local.get(null));
  expect(JSON.stringify(saved)).not.toContain('listed.test');
  await popup.getByTestId('site-follow').click();
  await expect(temporary).toHaveCount(0);
  expect(await rules()).toEqual([]);

  await popup.getByTestId('power').click();
  await expect(exit).toContainText('not routing');
  await expect(reason).toHaveCount(0);
  await popup.close();
});
