// Options page journeys cover setup, editing and export through the real UI with fictional credentials.
import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { CREDENTIALS, PORTS } from './servers/index.ts';
import { expect, test } from './fixtures.ts';

const SECRET = 'fictional-secret';

const PROFILE = `
proxies:
  - { name: Work, type: http, server: 127.0.0.1, port: ${PORTS.httpA}, username: demo, password: ${SECRET} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Work, DIRECT] }
rules:
  - MATCH,PROXY
`;

interface Overlay {
  rules?: string[];
  proxies?: Array<{ name: string; server: string; port: number; password?: string }>;
  siteRules?: Array<{ domain: string; action: string }>;
}

async function openOptions(context: BrowserContext, id: string, section: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/options.html#${section}`);
  return page;
}

test('Changing the export options never leaves the previous text available', async ({
  context,
  extensionId,
  rpc,
}) => {
  const source =
    PROFILE +
    `
proxy-providers:
  example:
    type: http
    url: "https://example.test/o'connor/?token=sample-query"
x-transport:
  ws-opts:
    path: /api?token=sample-path
`;
  await rpc('addLocalProfile', { name: 'Export demo', text: source });
  const page = await openOptions(context, extensionId, 'io');
  const text = page.getByTestId('export-text');
  await page.getByTestId('export-run').click();
  await expect(text).toHaveValue(new RegExp(SECRET));
  await expect(text).toHaveValue(/sample-query/);
  await expect(text).toHaveValue(/sample-path/);

  await page.getByRole('checkbox', { name: /Hide/ }).check();
  await expect(text).toHaveValue(/127\.0\.0\.1/);
  await expect(text).not.toHaveValue(new RegExp(SECRET));
  await expect(text).not.toHaveValue(/sample-query|sample-path/);

  // Intercept the copy in this test page so the user's clipboard stays untouched.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (value: string) => {
          document.body.dataset.copied = value;
          return Promise.resolve();
        },
      },
    });
  });
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', await text.inputValue());

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const file = readFileSync(await (await downloading).path(), 'utf8');
  expect(file).toContain('name: Work');
  expect(file).not.toContain(SECRET);
  expect(file).not.toMatch(/sample-query|sample-path/);
  await page.close();
});

test('Pasting a complete address replaces the old login and editing respects a draft', async ({
  context,
  extensionId,
  rpc,
}) => {
  const proxy = {
    name: 'Desk',
    type: 'http',
    server: '127.0.0.1',
    port: PORTS.httpA,
    username: 'demo',
    password: SECRET,
  };
  await rpc('saveManualProxy', { proxy });
  const page = await openOptions(context, extensionId, 'proxies');
  const server = page.getByTestId('manual-server');
  const edit = page.getByRole('button', { name: 'Edit Desk' });
  await server.fill('unsaved.test');
  page.once('dialog', (dialog) => void dialog.dismiss());
  await edit.click();
  await expect(server).toHaveValue('unsaved.test');
  page.once('dialog', (dialog) => void dialog.accept());
  await edit.click();
  await expect(page.getByTestId('manual-password')).toHaveValue(SECRET);
  await server.fill('http://bob:@new.example:3001');
  await server.blur();
  await expect(page.getByTestId('manual-password')).toHaveValue('');
  await page.getByTestId('manual-add').click();
  await expect
    .poll(async () => (await rpc<Overlay>('getOverlay')).proxies)
    .toEqual([{ name: 'Desk', type: 'http', server: 'new.example', port: 3001, username: 'bob' }]);
  await edit.click();
  await server.fill('http://other.example:3002');
  await server.blur();
  await expect(page.getByTestId('manual-username')).toHaveValue('');
  await expect(page.getByTestId('manual-password')).toHaveValue('');
  await page.close();
});

test('Use follows the clicked manual row even when another group lists B first', async ({
  context,
  extensionId,
  rpc,
}) => {
  for (const [name, type, port] of [
    ['Node A', 'http', PORTS.httpA],
    ['Node B', 'socks5', PORTS.socks],
  ]) {
    await rpc('saveManualProxy', { proxy: { name, type, server: '127.0.0.1', port } });
  }
  await rpc('addLocalProfile', {
    name: 'Order',
    text: `
proxy-groups:
  - { name: Other, type: select, proxies: [Node B] }
  - { name: Main, type: select, proxies: [DIRECT] }
rules: ['MATCH,Main']
`,
  });
  await rpc('selectProxy', { group: 'Main', proxy: 'DIRECT' });
  const page = await openOptions(context, extensionId, 'proxies');
  const site = await context.newPage();
  for (const [node, route] of [
    ['A', 'http-a'],
    ['B', 'socks'],
  ]) {
    await page.getByRole('button', { name: 'Use Node ' + node, exact: true }).click();
    await expect(page.getByTestId('proxies-notice')).toContainText(
      'Node ' + node + ' is the current exit',
    );
    const response = await site.goto(`http://node-${node}.test:${PORTS.origin}/echo`);
    expect(response?.headers()['x-ph-route']).toBe(route);
  }
  await page.close();
  await site.close();
});

test('Renaming a manual node respects its namesake and updates protected routes', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'Profile', text: PROFILE });
  await rpc('selectProxy', { group: 'PROXY', proxy: 'Work' });
  const node = { name: 'Work', type: 'socks5', server: '127.0.0.1', port: PORTS.socks };
  await rpc('saveManualProxy', { proxy: node });
  const site = await context.newPage();
  const route = async (host: string) =>
    (await site.goto(`http://${host}:${PORTS.origin}/echo`))?.headers()['x-ph-route'];
  expect(await route('before.test')).toBe('http-a');
  await rpc('saveManualProxy', { proxy: { ...node, name: 'Home' }, replaces: 'Work' });
  expect(await route('after.test')).toBe('http-a');
  await rpc('saveCustomRules', { rules: ['DOMAIN-SUFFIX,protected.test,Home', 'MATCH,DIRECT'] });
  expect(await route('a.protected.test')).toBe('socks');
  const page = await openOptions(context, extensionId, 'rules');
  const editor = page.getByTestId('custom-rules');
  const oldRules = 'DOMAIN-SUFFIX,protected.test,Home\nMATCH,DIRECT';
  await expect(editor).toHaveValue(oldRules);
  await editor.fill(oldRules + '\n# unfinished');
  await rpc('saveManualProxy', { proxy: { ...node, name: 'Office' }, replaces: 'Home' });
  const loadSaved = page.getByRole('button', { name: 'Load saved rules' });
  await expect(loadSaved).toBeVisible();
  await expect(editor).toHaveValue(oldRules + '\n# unfinished');
  await expect(page.getByTestId('custom-rules-save')).toBeDisabled();
  await loadSaved.click();
  await expect(editor).toHaveValue(oldRules.replace('Home', 'Office'));
  await page.close();
  expect(await route('b.protected.test')).toBe('socks');
  expect(await route('control.test')).toBe('direct');
  await site.close();
});

test('Saving rules keeps site rules added elsewhere, and removing a site keeps unsaved text', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('setSiteRule', { domain: 'first.test', action: 'proxy' });
  const page = await openOptions(context, extensionId, 'rules');
  await expect(page.getByText('first.test')).toBeVisible();
  // The popup adds an exception while this page is open.
  await rpc('setSiteRule', { domain: 'second.test', action: 'direct' });

  const editor = page.getByTestId('custom-rules');
  await editor.fill('DOMAIN-SUFFIX,custom.test');
  await expect(page.getByTestId('custom-rules-problems')).toContainText('Line 1');
  await editor.fill('DOMAIN-SUFFIX,custom.test,DIRECT');
  await expect(page.getByTestId('custom-rules-problems')).toHaveCount(0);
  const first = page.getByRole('listitem').filter({ hasText: 'first.test' });
  const remove = first.getByRole('button', { name: /Delete/ });
  await remove.click();
  await expect(first).toHaveCount(0);
  await expect(editor).toHaveValue('DOMAIN-SUFFIX,custom.test,DIRECT');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(first).toContainText('Always proxy');
  await remove.click();
  await expect(first).toHaveCount(0);

  await page.getByTestId('custom-rules-save').click();
  await expect
    .poll(async () => (await rpc<Overlay>('getOverlay')).rules)
    .toEqual(['DOMAIN-SUFFIX,custom.test,DIRECT']);
  expect((await rpc<Overlay>('getOverlay')).siteRules).toEqual([
    { domain: 'second.test', action: 'direct' },
  ]);
  await page.close();
});

test('Adding a manual proxy keeps site rules added while the form was open', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'proxies');
  await expect(page.getByTestId('manual-server')).toBeVisible();
  await rpc('setSiteRule', { domain: 'kept.test', action: 'direct' });
  await page.getByTestId('manual-server').fill('127.0.0.1');
  await page.getByTestId('manual-port').fill(String(PORTS.httpA));
  await page.getByTestId('manual-name').fill('Desk');
  await page.getByTestId('manual-add').click();
  await expect(page.getByTestId('manual-list')).toContainText('Desk');
  const overlay = await rpc<Overlay>('getOverlay');
  expect(overlay.proxies?.map((p) => p.name)).toEqual(['Desk']);
  expect(overlay.siteRules).toEqual([{ domain: 'kept.test', action: 'direct' }]);
  await page.close();
});

test('An invalid port explains the problem and keeps the form', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'proxies');
  const port = page.getByTestId('manual-port');
  await page.getByTestId('manual-server').fill('127.0.0.1');
  await port.fill('70000');
  await page.getByTestId('manual-name').fill('Desk');
  await page.getByTestId('manual-add').click();
  await expect(page.getByTestId('manual-error')).toContainText('65535');
  await expect(page.getByTestId('manual-server')).toHaveValue('127.0.0.1');
  await expect(page.getByTestId('manual-name')).toHaveValue('Desk');
  expect((await rpc<Overlay>('getOverlay')).proxies ?? []).toEqual([]);

  await port.fill(String(PORTS.httpA));
  await page.getByTestId('manual-add').click();
  await expect(page.getByTestId('manual-list')).toContainText('Desk');
  await page.close();
});

test('A pasted address fills the form, and the new proxy can be tested, edited, deleted and restored', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'proxies');
  const server = page.getByTestId('manual-server');
  const notice = page.getByTestId('proxies-notice');
  const list = page.getByTestId('manual-list');
  await server.fill(`127.0.0.1:${PORTS.dead}:demo:${SECRET}`);
  await server.press('Tab');
  await expect(server).toHaveValue('127.0.0.1');
  await expect(page.getByTestId('manual-port')).toHaveValue(String(PORTS.dead));
  await expect(page.getByTestId('manual-username')).toHaveValue('demo');
  await page.getByTestId('manual-name').fill('Desk');
  await page.getByTestId('manual-add').click();
  // The default profile picks its only proxy automatically, so saving it also connects it.
  await expect(notice).toContainText('Desk is the current exit');

  await page.getByRole('button', { name: 'Test Desk' }).click();
  await expect(notice).toContainText('Desk did not answer');
  await page.getByRole('button', { name: 'Edit Desk' }).click();
  await expect(server).toBeFocused();
  await expect(page.getByTestId('manual-password')).toHaveValue(SECRET);
  await page.getByTestId('manual-port').fill(String(PORTS.httpA));
  await page.getByTestId('manual-add').click();
  await expect(list).toContainText(`127.0.0.1:${PORTS.httpA}`);

  await rpc('saveCustomRules', { rules: ['# Work', 'DOMAIN-SUFFIX,work.example,Desk'] });
  await page.getByRole('button', { name: 'Delete Desk' }).click();
  await expect(list).not.toContainText('Desk');
  await expect(notice).toHaveText(
    /Deleted Desk\. Sites that used it now connect directly\. Custom rules that send sites to it: 1\./,
  );
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(list).toContainText('Desk');
  expect((await rpc<Overlay>('getOverlay')).proxies).toEqual([
    {
      name: 'Desk',
      type: 'http',
      server: '127.0.0.1',
      port: PORTS.httpA,
      username: 'demo',
      password: SECRET,
    },
  ]);
  await page.close();
});

test('Share links that cannot be read stay in the box with their line numbers', async ({
  context,
  extensionId,
}) => {
  const page = await openOptions(context, extensionId, 'proxies');
  const text = page.getByTestId('links-text');
  await text.fill('http://127.0.0.1:1#One\nnot a link\nvless://x@127.0.0.1:3#Three\nsocks5://bad');
  await page.getByTestId('links-add').click();
  await expect(page.getByTestId('manual-list')).toContainText('Three');
  await expect(text).toHaveValue('not a link\nsocks5://bad');
  await expect(page.getByTestId('links-error')).toContainText('Line 2');
  await expect(page.getByTestId('proxies-notice')).toContainText('cannot use 1');
  await page.close();
});

test('A list of plain addresses becomes proxies that sign in', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'proxies');
  const { username, password } = CREDENTIALS;
  const text = page.getByTestId('links-text');
  await text.fill('http://127.0.0.1:1#Link');
  await expect(page.getByTestId('links-type')).toHaveCount(0);
  await text.fill(
    `127.0.0.1:${PORTS.httpsAuth}:${username}:${password}\n127.0.0.1:${PORTS.httpsAuth}:other:wrong\nhost only`,
  );
  await page.getByLabel('Type of the addresses without a link').selectOption('HTTPS');
  await page.getByTestId('links-add').click();
  await expect(text).toHaveValue('host only');
  const list = page.getByTestId('manual-list');
  await expect(list).toContainText(`127.0.0.1:${PORTS.httpsAuth} 2`);

  await rpc('setMode', { mode: 'global' });
  await rpc('selectProxy', { group: 'GLOBAL', proxy: `127.0.0.1:${PORTS.httpsAuth}` });
  const site = await context.newPage();
  await site.goto(`http://www.list.test:${PORTS.origin}/echo`);
  expect(JSON.parse((await site.textContent('body')) ?? '{}')).toMatchObject({
    route: 'https-auth',
  });
  await site.close();
  await page.close();
});

test('The rule tester explains routes in plain language and follows rule changes', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'Tester', text: PROFILE });
  const page = await openOptions(context, extensionId, 'rules');
  const result = page.getByTestId('tester-result');
  await page.getByTestId('tester-url').fill('www.sample.test');
  await page.getByTestId('tester-run').click();
  await expect(page.getByTestId('tester-url')).toHaveValue('https://www.sample.test');
  await expect(result).toContainText('Through PROXY → Work');
  await expect(result).toContainText('Rule: all other sites');

  await rpc('setSiteRule', { domain: 'sample.test', action: 'direct' });
  await expect(result).toContainText('Connects directly');
  await expect(result).toContainText('Site rule: sample.test and its subdomains');
  await rpc('setEnabled', { enabled: false });
  await expect(result).toContainText('after you turn it on');
  await page.close();
});

test('Invalid text cannot replace a working local profile', async ({ rpc }) => {
  const { id } = await rpc<{ id: string }>('addLocalProfile', { name: 'Editable', text: PROFILE });
  await expect(rpc('saveProfileText', { id, text: 'proxies: [' })).rejects.toThrow(/YAML|format/);
  const detail = await rpc<{ text: string; stats: { usable: number } }>('getProfile', { id });
  expect(detail.text).toBe(PROFILE);
  expect(detail.stats.usable).toBe(1);
});

test('Importing explains usable proxies, and a broken edit keeps the text and the working profile', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'profiles');
  const notice = page.getByTestId('profiles-notice');
  const yaml = PROFILE.replace(
    'proxy-groups:',
    '  - { name: Remote, type: vless, server: 127.0.0.1, port: 1, uuid: x }\nproxy-groups:',
  );
  await page
    .getByTestId('local-file')
    .setInputFiles({ name: 'Travel.yaml', mimeType: 'text/yaml', buffer: Buffer.from(yaml) });
  await expect(page.getByTestId('local-name')).toHaveValue('Travel');
  await page.getByTestId('local-add').click();
  await expect(notice).toContainText('Added Travel. It is now in use.');
  await expect(notice).toContainText('can use 1 of 2 proxies');
  await expect(notice).toContainText('vless');

  // A second profile leaves the working one in place and offers the switch.
  await page.getByTestId('local-text').fill('http://127.0.0.1:1#One');
  await page.getByTestId('local-name').fill('Spare');
  await page.getByTestId('local-add').click();
  await expect(notice).toContainText('Added Spare. It is not in use yet.');
  expect((await rpc<{ exit: string }>('getStatus')).exit).toBe('Work');

  await page.getByRole('button', { name: 'Edit Travel' }).click();
  const text = page.getByTestId('profile-text');
  await expect(text).toBeInViewport();
  await text.fill('proxies:\n  - {');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-detail').getByTestId('profiles-error')).toBeVisible();
  await expect(text).toHaveValue('proxies:\n  - {');
  expect((await rpc<{ exit: string }>('getStatus')).exit).toBe('Work');
  await page.close();
});

test('Profile details describe the selected profile even when it is inactive', async ({ rpc }) => {
  await rpc('addLocalProfile', { name: 'Active', text: PROFILE });
  const { id } = await rpc<{ id: string }>('addLocalProfile', {
    name: 'Spare',
    text: 'http://127.0.0.1:1#One\nhttp://127.0.0.1:2#Two\nvless://x@127.0.0.1:3#Three',
  });
  type Detail = { stats: { proxies: number; usable: number } };
  const viewed = await rpc<Detail>('getProfile', { id });
  expect(viewed.stats).toMatchObject({ proxies: 3, usable: 2 });
  const saved = await rpc<Detail>('saveProfileText', { id, text: 'http://127.0.0.1:1#One' });
  expect(saved.stats).toMatchObject({ proxies: 1, usable: 1 });
});

test('A subscription that never downloaded leaves no entry behind and can be retried', async ({
  context,
  extensionId,
  network,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'profiles');
  const url = `http://sub.test:${PORTS.origin}/late-subscription`;
  network.origin.pages.set('/late-subscription', { status: 404, body: 'Not found' });
  await page.getByTestId('remote-url').fill(url);
  await page.getByTestId('remote-add').click();
  await expect(page.getByTestId('profiles-error')).toContainText('404');
  await expect(page.getByTestId('remote-url')).toHaveValue(url);
  expect(await rpc<unknown[]>('listProfiles')).toEqual([]);

  network.origin.pages.set('/late-subscription', { body: PROFILE });
  await page.getByTestId('remote-add').click();
  await expect(page.getByTestId('profile-list')).toContainText('sub.test');
  expect(await rpc<unknown[]>('listProfiles')).toHaveLength(1);
  await page.close();
});

test('Unsaved input survives a visit to another section and is marked in the sidebar', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'rules');
  const mark = page.getByTestId('nav-rules').getByRole('img', { name: 'Unsaved changes' });
  await page.getByTestId('custom-rules').fill('DOMAIN,draft.test,DIRECT');
  await expect(mark).toBeVisible();

  await page.getByTestId('nav-proxies').click();
  await page.getByTestId('manual-server').fill('proxy.example.com');
  await expect(page.getByTestId('nav-proxies')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('nav-rules').click();
  await expect(page.getByTestId('custom-rules')).toHaveValue('DOMAIN,draft.test,DIRECT');

  await page.getByTestId('custom-rules-save').click();
  await expect(mark).toHaveCount(0);
  expect((await rpc<Overlay>('getOverlay')).rules).toEqual(['DOMAIN,draft.test,DIRECT']);
  await page.getByTestId('nav-proxies').click();
  await expect(page.getByTestId('manual-server')).toHaveValue('proxy.example.com');

  // A section without unsaved input shows changes made elsewhere when the user returns.
  await rpc('saveCustomRules', { rules: [] });
  await page.getByTestId('nav-rules').click();
  await expect(page.getByTestId('custom-rules')).toHaveValue('');
  await page.close();
});

test('A SwitchyOmega backup becomes profiles that route like the original', async ({
  context,
  extensionId,
  rpc,
  network,
}) => {
  const proxy = (scheme: string, port: number) => ({
    profileType: 'FixedProfile',
    fallbackProxy: { scheme, host: '127.0.0.1', port },
    bypassList: [{ conditionType: 'BypassCondition', pattern: '*.lan.test' }],
  });
  const rule = (conditionType: string, pattern: string, profileName: string) => ({
    condition: { conditionType, pattern },
    profileName,
  });
  const profiles: Record<string, object> = {
    'Office, main': proxy('http', PORTS.httpA),
    Other: proxy('socks5', PORTS.socks),
    'auto switch': {
      profileType: 'SwitchProfile',
      rules: [
        rule('HostWildcardCondition', '*.site.test', 'Office, main'),
        rule('UrlRegexCondition', '^http://regex\\.test/a', 'Other'),
        rule('HostWildcardCondition', '**.other.test', 'Other'),
      ],
      defaultProfileName: 'direct',
    },
    'all in one': { profileType: 'SwitchProfile', rules: [], defaultProfileName: 'Other' },
  };
  const backup = {
    schemaVersion: 2,
    '-startupProfileName': 'auto switch',
    ...Object.fromEntries(
      Object.entries(profiles).map(([name, value]) => [`+${name}`, { name, ...value }]),
    ),
  };
  const page = await openOptions(context, extensionId, 'profiles');
  // The form is below the fold here, while the result appears above the list.
  await page.setViewportSize({ width: 1000, height: 420 });
  await page.getByTestId('local-file').setInputFiles({
    name: 'OmegaOptions.bak',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(page.getByTestId('local-text')).toHaveValue(/schemaVersion/);
  await page.getByTestId('local-add').click();

  const notice = page.getByTestId('profiles-notice');
  await expect(notice).toContainText('Added auto switch. It is now in use.');
  await expect(notice).toContainText('Also added: all in one.');
  await expect(notice).toBeInViewport();
  const left = page.getByTestId('profiles-not-converted');
  await expect(left).toContainText('Not converted: 1');
  await expect(left.getByRole('listitem')).toContainText('UrlRegex ^http://regex\\.test/a');
  await expect(left.getByRole('listitem')).toBeInViewport();

  const visit = await context.newPage();
  const route = async (host: string) => {
    await visit.goto(`http://${host}:${PORTS.origin}/echo`);
    return network.origin.log.findLast((request) => request.host.startsWith(host))?.route;
  };
  expect(await route('www.site.test')).toBe('http-a');
  expect(await route('site.test')).toBe('http-a');
  expect(await route('www.other.test')).toBe('socks');
  expect(await route('other.test')).toBe('direct');
  expect(await route('nas.lan.test')).toBe('direct');

  await page.locator('[data-profile="all in one"]').getByRole('button', { name: /^Use/ }).click();
  await expect(page.locator('[data-profile="all in one"]')).toContainText('In use');
  expect(await route('direct.test')).toBe('socks');
  expect(await route('nas.lan.test')).toBe('direct');

  // The profile keeps the rule that was left out, next to its neighbors.
  const list = await rpc<Array<{ id: string; name: string }>>('listProfiles');
  const { text } = await rpc<{ text: string }>('getProfile', {
    id: list.find((profile) => profile.name === 'auto switch')!.id,
  });
  expect(text).toContain('# Not converted: UrlRegex ^http://regex\\.test/a → Other');
  await visit.close();
  await page.close();
});

test('A backup restores everything after a reset, and a restore can be undone', async ({
  context,
  extensionId,
  rpc,
  network,
}) => {
  await rpc('addLocalProfile', {
    name: 'Home',
    text: `
proxies:
  - { name: One, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
  - { name: Two, type: socks5, server: 127.0.0.1, port: ${PORTS.socks} }
proxy-groups: [{ name: PROXY, type: select, proxies: [One, Two] }]
rules: ['MATCH,PROXY']
`,
  });
  await rpc('selectProxy', { group: 'PROXY', proxy: 'Two' });
  await rpc('setSiteRule', { domain: 'direct.test', action: 'direct' });
  const page = await openOptions(context, extensionId, 'io');
  const saved = page.waitForEvent('download');
  await page.getByTestId('backup-download').click();
  const download = await saved;
  expect(download.suggestedFilename()).toMatch(/^proxyhelper-backup-\d{4}-\d\d-\d\d\.json$/);
  const file = await download.path();

  // Lose everything, then add something that the restore replaces.
  const [profile] = await rpc<Array<{ id: string }>>('listProfiles');
  await rpc('deleteProfile', { id: profile!.id });
  await rpc('setSiteRule', { domain: 'direct.test', action: null });
  await rpc('saveCustomRules', { rules: ['DOMAIN,later.test,DIRECT'] });

  const visit = await context.newPage();
  const route = async (host: string) => {
    await visit.goto(`http://${host}:${PORTS.origin}/echo`);
    return network.origin.log.findLast((request) => request.host.startsWith(host))?.route;
  };
  expect(await route('www.site.test')).toBe('direct');

  const confirmation = page.getByTestId('backup-confirm');
  await page.getByTestId('backup-file').setInputFiles(file);
  await expect(confirmation).toContainText('Home');
  expect(await rpc('listProfiles')).toEqual([]);
  await page.getByTestId('backup-replace').click();
  const restored = page.getByTestId('backup-restored');
  await expect(restored).toContainText('Backup restored');
  expect(await route('www.site.test')).toBe('socks');
  expect(await route('www.direct.test')).toBe('direct');
  expect((await rpc<Overlay>('getOverlay')).rules ?? []).toEqual([]);

  // The way back survives a reload of the page.
  await page.reload();
  await restored.getByRole('button', { name: 'Undo' }).click();
  await expect(restored).toHaveCount(0);
  expect((await rpc<Overlay>('getOverlay')).rules).toEqual(['DOMAIN,later.test,DIRECT']);
  expect(await rpc('listProfiles')).toEqual([]);

  // A profile is easy to mistake for a backup.
  await page.getByTestId('backup-file').setInputFiles({
    name: 'profile.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"proxies": []}'),
  });
  await expect(page.getByRole('alert')).toContainText('not a ProxyHelper backup');
  await visit.close();
  await page.close();
});

test('The sidebar search finds a section by the settings it contains', async ({
  context,
  extensionId,
}) => {
  const page = await openOptions(context, extensionId, 'profiles');
  const items = page.getByRole('navigation').getByRole('link');
  await page.getByRole('searchbox').fill('webrtc');
  await expect(items).toHaveText(['Identity & privacy']);
  await page.getByRole('searchbox').fill('language');
  await expect(items).toHaveText(['Identity & privacy', 'Preferences']);
  await page.getByRole('searchbox').fill('no such setting');
  await expect(items).toHaveCount(0);
  await expect(page.getByRole('navigation')).toContainText('No matching settings');
  await page.close();
});

test('Identity settings show unsaved changes and confirm the save next to the button', async ({
  context,
  extensionId,
  rpc,
}) => {
  const page = await openOptions(context, extensionId, 'identity');
  const save = page.getByTestId('identity-save');
  const state = page.getByTestId('identity-save-state');
  await expect(save).toBeDisabled();
  await page.getByTestId('identity-mode').selectOption('auto');
  await expect(state).toHaveText('Unsaved changes');
  await page.getByTestId('identity-mode').selectOption('off');
  await expect(save).toBeDisabled();

  await page.getByTestId('identity-mode').selectOption('auto');
  await expect(save).toBeInViewport();
  await save.click();
  await expect(state).toHaveText('Saved');
  const settings = await rpc<{ identity: { mode: string } }>('getSettings');
  expect(settings.identity.mode).toBe('auto');
  await page.close();
});
