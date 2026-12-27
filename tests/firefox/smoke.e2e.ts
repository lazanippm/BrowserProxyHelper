// Firefox routes requests itself instead of running a PAC script, so check the whole path in a real browser.
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import {
  BINARY_RULE_SET,
  CREDENTIALS,
  OTHER_LOGIN,
  PORTS,
  startTestNetwork,
  type TestNetwork,
} from '../e2e/servers/index.ts';
import { GATHER_CANDIDATES } from '../e2e/servers/stun.ts';
import { READ_WINDOWS } from '../e2e/servers/windows.ts';
import { launchFirefox, type Firefox } from './firefox.ts';

const EXTENSION_DIR = fileURLToPath(
  new URL('../../packages/extension/.output/firefox-mv3', import.meta.url),
);
const CHECK_PAGE = readFileSync(new URL('../../tools/check/index.html', import.meta.url), 'utf8');

const LOGIN = `username: ${CREDENTIALS.username}, password: ${CREDENTIALS.password}`;
const PROFILE = `
proxies:
  - { name: JP HTTP, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
  - { name: JP auth, type: http, server: 127.0.0.1, port: ${PORTS.httpAuth}, ${LOGIN} }
  - { name: Strict, type: http, server: 127.0.0.1, port: ${PORTS.httpStrict}, ${LOGIN} }
  - { name: HTTPS auth, type: http, tls: true, server: 127.0.0.1, port: ${PORTS.httpsAuth}, ${LOGIN} }
  - { name: SOCKS, type: socks5, server: 127.0.0.1, port: ${PORTS.socks} }
  - { name: SOCKS auth, type: socks5, server: 127.0.0.1, port: ${PORTS.socksAuth}, ${LOGIN} }
proxy-groups:
  - name: PROXY
    type: select
    url: 'http://cp.test:${PORTS.origin}/generate_204'
    proxies: [JP HTTP, JP auth, Strict, HTTPS auth, SOCKS, SOCKS auth, DIRECT]
rules:
  - DOMAIN-SUFFIX,shop.direct.test,PROXY
  - DOMAIN-SUFFIX,direct.test,DIRECT
  - DOMAIN-SUFFIX,blocked.test,REJECT
  - DOMAIN,exact.test,DIRECT
  - MATCH,PROXY
`;

type Rpc = <T = unknown>(method: string, params?: unknown) => Promise<T>;

interface Status {
  siteAccess: string;
  privateWindows: string;
  lastApply: { error?: string };
  groups: Array<{ name: string; members: Array<{ name: string; alive?: boolean }> }>;
}

interface IdentityView {
  applied: { timezone?: string } | null;
  webrtc: { value: string | null };
}

interface Fixtures {
  httpProxyPort: number;
  firefox: Firefox;
  rpc: Rpc;
  /** Load a site and return the route its requests took. */
  route: (host: string) => Promise<string>;
}

const test = base.extend<Fixtures, { network: TestNetwork }>({
  httpProxyPort: [0, { option: true }],
  network: [
    // eslint-disable-next-line no-empty-pattern -- Playwright fixtures require a destructured argument.
    async ({}, use) => {
      const network = await startTestNetwork({ certDir: join(tmpdir(), 'proxyhelper-e2e-certs') });
      network.origin.pages.set('/check', { body: CHECK_PAGE });
      network.origin.pages.set('/subscription', { body: PROFILE });
      await use(network);
      await network.close();
    },
    { scope: 'worker', auto: true },
  ],
  firefox: async ({ httpProxyPort }, use) => {
    if (!existsSync(EXTENSION_DIR)) {
      throw new Error(`Extension build missing at ${EXTENSION_DIR}. Run pnpm build:firefox first.`);
    }
    const firefox = await launchFirefox(EXTENSION_DIR, httpProxyPort);
    await use(firefox);
    await firefox.close();
  },
  rpc: async ({ firefox }, use) => {
    const page = await firefox.openExtensionPage('options.html#about');
    await use(async <T>(method: string, params?: unknown) => {
      const request = JSON.stringify({ kind: 'ph-rpc', method, params });
      type Response = { ok: true; result: T } | { ok: false; error: { message: string } };
      const response = await firefox.evaluate<Response>(
        page,
        `browser.runtime.sendMessage(${request})`,
      );
      if (!response.ok) throw new Error(`${method}: ${response.error.message}`);
      return response.result;
    });
  },
  route: async ({ firefox }, use) => {
    const tab = await firefox.newTab();
    await use(async (host) => {
      await firefox.goto(tab, `http://${host}:${PORTS.origin}/echo`);
      const body = await firefox.evaluate<string>(tab, 'document.body.textContent');
      return (JSON.parse(body) as { route: string }).route;
    });
  },
});

test('Every proxy type, direct sites and blocked sites work, also after the background restarts', async ({
  firefox,
  rpc,
  route,
}) => {
  await rpc('addLocalProfile', { name: 'routing', text: PROFILE });
  const expected = {
    'JP HTTP': 'http-a',
    'JP auth': 'http-auth',
    Strict: 'http-strict',
    'HTTPS auth': 'https-auth',
    SOCKS: 'socks',
    'SOCKS auth': 'socks-auth',
    DIRECT: 'direct',
  };
  for (const [proxy, name] of Object.entries(expected)) {
    await rpc('selectProxy', { group: 'PROXY', proxy });
    expect(await route('www.site.test'), proxy).toBe(name);
  }
  await rpc('selectProxy', { group: 'PROXY', proxy: 'SOCKS auth' });
  expect(await route('www.direct.test')).toBe('direct');
  await expect(route('www.blocked.test')).rejects.toThrow(/NS_ERROR/);

  await firefox.stopBackground();
  expect(await route('www.restarted.test')).toBe('socks-auth');

  await rpc('setEnabled', { enabled: false });
  expect(await route('www.off.test')).toBe('direct');
  await firefox.stopBackground();
  expect(await route('www.off-restarted.test')).toBe('direct');
  await rpc('setEnabled', { enabled: true });
  expect(await route('www.on.test')).toBe('socks-auth');
});

test.describe('Firefox uses its own proxy while ProxyHelper is off', () => {
  test.use({ httpProxyPort: PORTS.httpA });

  test('a matching saved login stays private across restarts', async ({
    firefox,
    network,
    rpc,
    route,
  }) => {
    const stats = network.httpA.stats;
    const before = stats.badCredentials;
    await rpc('setEnabled', { enabled: false });
    expect(await route('before.test')).toBe('http-a');
    const text = `
proxies:
  - { name: Saved, type: http, server: 127.0.0.1, port: ${PORTS.httpA}, ${LOGIN} }
rules:
  - MATCH,Saved
`;
    await rpc('addLocalProfile', { name: 'matching endpoint', text });
    expect(await route('disabled.test')).toBe('http-a');
    expect(stats.badCredentials).toBe(before);
    await firefox.stopBackground();
    expect(await route('disabled-restarted.test')).toBe('http-a');
    expect(stats.badCredentials).toBe(before);
  });
});

test('A corrected password applies to the next connection', async ({
  firefox,
  network,
  rpc,
  route,
}) => {
  const proxy = { name: 'Edited', type: 'http', server: '127.0.0.1', port: PORTS.httpStrict };
  await rpc('saveManualProxy', { proxy: { ...proxy, ...CREDENTIALS, password: 'wrong' } });
  await rpc('setMode', { mode: 'global' });
  await rpc('selectProxy', { group: 'GLOBAL', proxy: 'Edited' });
  await expect(route('www.site.test')).rejects.toThrow();
  await rpc('saveManualProxy', { proxy: { ...proxy, ...CREDENTIALS }, replaces: 'Edited' });
  expect(await route('www.site.test')).toBe('http-strict');

  // WebSockets always use a tunnel, as HTTPS sites do.
  const { stats } = network.httpStrict;
  const target = `www.site.test:${PORTS.origin}`;
  const before = { connects: stats.connects, refused: stats.refusals.get(target) ?? 0 };
  stats.users.delete(target);
  const tab = await firefox.newTab();
  await firefox.goto(tab, `http://www.site.test:${PORTS.origin}/echo`);
  await firefox.evaluate(
    tab,
    `new Promise((resolve) => {
      const socket = new WebSocket('ws://www.site.test:${PORTS.origin}/');
      socket.onopen = socket.onerror = () => resolve(true);
    })`,
  );
  expect(stats.connects).toBeGreaterThan(before.connects);
  expect(stats.users.get(target)).toBe(CREDENTIALS.username);
  expect(stats.refusals.get(target) ?? 0).toBe(before.refused);
});

test('Anonymous HTTP never inherits a saved SOCKS login and failover uses the backup account', async ({
  network,
  rpc,
  route,
}) => {
  const text = `
proxies:
  - { name: Saved, type: socks5, server: 127.0.0.1, port: ${PORTS.httpA}, ${LOGIN} }
  - { name: Anonymous, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
  - { name: Unused, type: http, server: 127.0.0.1, port: ${PORTS.httpAuth}, ${LOGIN} }
  - { name: Primary, type: http, server: 127.0.0.1, port: ${PORTS.dead} }
  - { name: Backup, type: http, server: 127.0.0.1, port: ${PORTS.httpAuth}, username: ${OTHER_LOGIN.username}, password: ${OTHER_LOGIN.password} }
proxy-groups:
  - { name: Exit, type: fallback, proxies: [Primary, Backup] }
rules: ['DOMAIN,anonymous.test,Anonymous', 'DOMAIN,failover.test,Exit', 'MATCH,DIRECT']
`;
  await rpc('addLocalProfile', { name: 'Accounts', text });
  const before = network.httpA.stats.badCredentials;
  expect(await route('anonymous.test')).toBe('http-a');
  expect(network.httpA.stats.badCredentials).toBe(before);
  const url = `http://failover.test:${PORTS.origin}/echo`;
  network.httpAuth.stats.users.delete(url);
  expect(await route('failover.test')).toBe('http-auth');
  expect(network.httpAuth.stats.users.get(url)).toBe(OTHER_LOGIN.username);
  await expect(rpc('testGroup', { group: 'GLOBAL', proxy: 'Unused' })).rejects.toThrow(/login/i);
});

test('A failed list cannot change site traffic and restore clears temporary exceptions', async ({
  network,
  rpc,
  route,
}) => {
  network.origin.pages.set('/unavailable.list', { status: 500, body: 'Unavailable' });
  const text = `
proxies:
  - { name: Work, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Work] }
rule-providers:
  items: { type: http, behavior: domain, format: text, url: 'http://lists.test:${PORTS.origin}/unavailable.list' }
rules: ['DOMAIN,mail.lists.test,REJECT','DOMAIN,portal.lists.test,DIRECT','RULE-SET,items,PROXY','MATCH,DIRECT']
`;
  await rpc('addLocalProfile', { name: 'Lists', text });
  await expect
    .poll(async () => (await rpc<{ missingReason?: string }>('getStatus')).missingReason)
    .toContain('500');
  expect(await route('portal.lists.test')).toBe('direct');
  await expect(route('mail.lists.test')).rejects.toThrow();
  const domain = 'policy.test';
  await rpc('setSiteRule', { domain, action: 'reject' });
  const backup = await rpc<{ text: string }>('createBackup');
  await rpc('setSiteRule', { domain, action: 'direct', temporary: true });
  expect(await route(domain)).toBe('direct');
  await rpc('restoreBackup', { text: backup.text });
  await expect(route(domain)).rejects.toThrow();
  await rpc('undoRestore');
  expect(await route(domain)).toBe('direct');
});

test('A custom rule follows the manual exit when a subscription gains a namesake', async ({
  network,
  rpc,
  route,
}) => {
  const profile = (extra: string) => `
proxies:
  - { name: Office, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
${extra}
proxy-groups:
  - { name: PROXY, type: select, include-all-proxies: true }
rules: ['MATCH,PROXY']
`;
  const path = '/manual-alias';
  network.origin.pages.set(path, { body: profile('') });
  const { id } = await rpc<{ id: string }>('addRemoteProfile', {
    url: `http://lists.test:${PORTS.origin}${path}`,
  });
  await rpc('saveManualProxy', {
    proxy: { name: 'Desk', type: 'http', server: '127.0.0.1', port: PORTS.httpA },
  });
  await rpc('selectProxy', { group: 'PROXY', proxy: 'Desk' });
  await rpc('saveCustomRules', { rules: ['DOMAIN,work.test,Desk'] });
  expect(await route('work.test')).toBe('http-a');
  network.origin.pages.set(path, {
    body: profile(`  - {name: Desk, type: socks5, server: 127.0.0.1, port: ${PORTS.socks}}`),
  });
  await rpc('refreshProfile', { id });
  expect(await route('work.test')).toBe('http-a');
  expect(await route('ordinary.test')).toBe('http-a');
  const { text } = await rpc<{ text: string }>('createBackup');
  await rpc('restoreBackup', { text });
  expect(await route('work.test')).toBe('http-a');
});

test('Proxies with one address sign in as the selected one', async ({
  firefox,
  network,
  rpc,
  route,
}) => {
  const node = (name: string, { username, password }: typeof CREDENTIALS | typeof OTHER_LOGIN) =>
    `  - { name: ${name}, type: http, server: 127.0.0.1, port: ${PORTS.httpAuth}, username: ${username}, password: ${password} }`;
  const text = `
proxies:
${node('First', CREDENTIALS)}
${node('Second', OTHER_LOGIN)}
proxy-groups:
  - { name: PROXY, type: select, proxies: [First, Second] }
rules: ['MATCH,PROXY']
`;
  await rpc('addLocalProfile', { name: 'Gateway', text });
  const { stats } = network.httpAuth;
  const tab = await firefox.newTab();
  const secure = `www.site.test:${PORTS.originTls}`;
  const select = async (name: string, { username }: { username: string }) => {
    await rpc('selectProxy', { group: 'PROXY', proxy: name });
    expect(await route('www.site.test')).toBe('http-auth');
    expect(stats.users.get(`http://www.site.test:${PORTS.origin}/echo`)).toBe(username);
  };
  const openTunnel = async ({ username }: { username: string }) => {
    await firefox.goto(tab, `https://${secure}/echo`);
    expect(stats.users.get(secure)).toBe(username);
  };
  await select('First', CREDENTIALS);
  await openTunnel(CREDENTIALS);
  await select('Second', OTHER_LOGIN);
  // The tunnel to this site is still open, but belongs to the other login.
  await openTunnel(OTHER_LOGIN);
  await select('First', CREDENTIALS);
  expect((await rpc<{ exitKeepsLogin?: boolean }>('getStatus')).exitKeepsLogin).toBeUndefined();
});

test('Rule sets load in both formats, also if only the proxy reaches the server', async ({
  network,
  rpc,
  route,
}) => {
  const list = '/geo/geosite/gfw.list';
  network.origin.pages.set(list, { body: '+.listed.test\n', contentType: 'text/plain' });
  network.origin.blocked.add(list);
  network.origin.pages.set('/shop.mrs', { body: BINARY_RULE_SET });
  const text = `
proxies:
  - { name: A, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [A] }
rule-providers:
  shop: { type: http, behavior: domain, format: mrs, url: 'http://lists.test:${PORTS.origin}/shop.mrs' }
rules: ['GEOSITE,gfw,PROXY', 'RULE-SET,shop,PROXY', 'MATCH,DIRECT']
x-proxyhelper: { geodata: { base-url: 'http://lists.test:${PORTS.origin}/geo' } }
`;
  await rpc('addLocalProfile', { name: 'lists', text });
  await expect.poll(() => route('www.listed.test')).toBe('http-a');
  await expect.poll(() => route('www.shop.test')).toBe('http-a');
  await expect.poll(() => route('lists.test')).toBe('direct');
});

test('Requests that fail over keep credentials apart, and the log names the exit in use', async ({
  firefox,
  network,
  rpc,
  route,
}) => {
  const text = `
proxies:
  - { name: Dead, type: http, server: 127.0.0.1, port: ${PORTS.dead}, ${LOGIN} }
  - { name: Strict, type: http, server: 127.0.0.1, port: ${PORTS.httpStrict}, ${LOGIN} }
  - { name: Open, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: To direct, type: fallback, proxies: [Dead, DIRECT] }
  - { name: To strict, type: fallback, proxies: [Dead, Strict] }
  - { name: To open, type: fallback, proxies: [Dead, Open] }
rules:
  - DOMAIN-SUFFIX,strict.test,To strict
  - DOMAIN-SUFFIX,open.test,To open
  - DOMAIN-SUFFIX,plain.test,Open
  - MATCH,To direct
`;
  await rpc('addLocalProfile', { name: 'failover', text });
  network.origin.log.length = 0;
  expect(await route('www.direct.test')).toBe('direct');
  expect(await route('www.strict.test')).toBe('http-strict');
  expect(await route('www.open.test')).toBe('http-a');
  expect(network.origin.log.length).toBeGreaterThan(2);
  for (const { headers } of network.origin.log)
    expect(headers).not.toHaveProperty('proxy-authorization');
  expect(network.httpA.stats.badCredentials).toBe(0);

  const page = await firefox.openExtensionPage('options.html#log');
  const logText = () => firefox.evaluate<string>(page, 'document.body.innerText');
  await expect.poll(logText).toContain('The browser connected directly instead');
  expect(await logText()).toContain('The browser used Strict instead');
  expect(await logText()).toContain('The browser used Open instead');
  // Nothing to say about a request that took the first proxy of its route.
  await rpc('clearLog', {});
  expect(await route('www.plain.test')).toBe('http-a');
  await expect.poll(logText).toContain('www.plain.test');
  expect(await logText()).not.toContain('instead');
});

test('HTTP subscriptions and latency tests are not upgraded to HTTPS', async ({ rpc }) => {
  await rpc('addRemoteProfile', { url: `http://sub.test:${PORTS.origin}/subscription` });
  const status = await rpc<Status>('testGroup', { group: 'PROXY' });
  const members = status.groups.find((group) => group.name === 'PROXY')!.members;
  expect(members.filter((m) => m.name !== 'DIRECT').map((m) => [m.name, m.alive])).toEqual([
    ['JP HTTP', true],
    ['JP auth', true],
    ['Strict', true],
    ['HTTPS auth', true],
    ['SOCKS', true],
    ['SOCKS auth', true],
  ]);
});

test('Pages and their frames see one identity, excluded sites the real one', async ({
  firefox,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'identity', text: PROFILE });
  // Adding proxy credentials to the request headers must not undo the change to Accept-Language.
  await rpc('selectProxy', { group: 'PROXY', proxy: 'JP auth' });
  const { identity } = await rpc<{ identity: object }>('getSettings');
  await rpc('updateSettings', {
    patch: { identity: { ...identity, mode: 'auto', exclude: ['skip.test'] } },
  });
  const view = () => rpc<IdentityView>('getIdentity', {});
  await expect.poll(async () => (await view()).applied?.timezone).toBe('Asia/Tokyo');
  expect((await view()).webrtc.value).toBe('disable_non_proxied_udp');

  const tab = await firefox.newTab();
  const check = async (host: string) => {
    await firefox.goto(tab, `http://${host}:${PORTS.origin}/check`);
    return firefox.evaluate<{ zone: string; language: string; failures: string[] }>(
      tab,
      `window.phCheckReady.then(({ checks, values }) => ({
        zone: values['Intl default time zone'],
        language: values['Accept-Language'],
        failures: checks.filter((c) => c.ok === false).map((c) => c.name),
      }))`,
    );
  };
  const exit = { zone: 'Asia/Tokyo', language: 'ja-JP,ja;q=0.9', failures: [] };
  expect(await check('www.site.test')).toEqual(exit);
  // An earlier rule sends this part of the direct domain through the proxy.
  expect(await check('www.shop.direct.test')).toEqual(exit);
  expect(await check('www.exact.test')).toEqual(exit);
  for (const host of ['www.skip.test', 'www.direct.test', 'exact.test']) {
    const real = await check(host);
    expect(real.failures).toEqual([]);
    expect(real.language).not.toContain('ja');
  }

  // Frames and popups have a window before their page loads.
  const windows = () => firefox.evaluate<Record<string, Array<string | null>>>(tab, READ_WINDOWS);
  const same = (value: string) => ({
    src: [value, value],
    srcdoc: [value, value],
    contentDocument: [value, value],
    object: [null, value],
    open: [value, value],
  });
  const real = await windows();
  expect(real).toEqual(same(real.src![0]!));
  expect(real.src![0]).not.toContain('ja');
  await check('www.site.test');
  expect(await windows()).toEqual(same('Asia/Tokyo,-540,ja-JP'));

  // Global mode ignores the rules and sends the direct domain through the proxy too.
  await rpc('setMode', { mode: 'global' });
  await expect.poll(() => check('www.direct.test')).toEqual(exit);

  await rpc('setMode', { mode: 'direct' });
  await expect.poll(async () => (await view()).webrtc.value).not.toBe('disable_non_proxied_udp');
  expect((await view()).applied).toBeNull();
});

test('WebRTC offers no way around the proxy, and works again in direct mode', async ({
  firefox,
  rpc,
  network,
}) => {
  await rpc('addLocalProfile', { name: 'webrtc', text: PROFILE });
  const value = async () => (await rpc<IdentityView>('getIdentity', {})).webrtc.value;
  await expect.poll(value).toBe('disable_non_proxied_udp');
  const tab = await firefox.newTab();
  const gather = async () => {
    network.stun.packets = 0;
    await firefox.goto(tab, `http://www.site.test:${PORTS.origin}/check`);
    const candidates = await firefox.evaluate<string[]>(tab, `${GATHER_CANDIDATES}(${PORTS.stun})`);
    return { candidates, packets: network.stun.packets };
  };
  expect(await gather()).toEqual({ candidates: [], packets: 0 });

  // Firefox does not use the loopback interface, so an open UDP port shows that WebRTC works again.
  await rpc('setMode', { mode: 'direct' });
  await expect.poll(value).not.toBe('disable_non_proxied_udp');
  expect((await gather()).candidates.join('\n')).toMatch(/ UDP .+ typ host/);
});

test('Private windows skip the proxy until allowed, then follow the setting', async ({
  firefox,
  network,
}) => {
  const open = async (host: string) => {
    await firefox.openPrivateWindow(`http://${host}:${PORTS.origin}/echo`);
    const visit = () => network.origin.log.find((request) => request.host.startsWith(host));
    await expect.poll(visit).toBeTruthy();
    return visit()!.route;
  };
  // Allowing private windows restarts the extension and closes its pages.
  const connect = async (section: string) => {
    const page = await firefox.openExtensionPage(`options.html#${section}`);
    return async <T>(method: string, params?: unknown) => {
      const request = JSON.stringify({ kind: 'ph-rpc', method, params });
      const reply = await firefox.evaluate<{ result: T }>(
        page,
        `browser.runtime.sendMessage(${request})`,
      );
      return reply.result;
    };
  };
  let call = await connect('settings');
  await call('addLocalProfile', { name: 'private', text: PROFILE });
  expect((await call<Status>('getStatus')).privateWindows).toBe('off');
  expect(await open('kept-out.test')).toBe('direct');

  await firefox.allowPrivateWindows();
  call = await connect('rules');
  await expect.poll(async () => (await call<Status>('getStatus')).privateWindows).toBe('same');
  expect(await open('allowed.test')).toBe('http-a');
  await call('updateSettings', { patch: { incognito: 'direct' } });
  expect(await open('around.test')).toBe('direct');
  // The log is open to anyone at this computer, so it leaves private windows out.
  expect(await call('getLog', {})).toEqual([]);
});

test('Withdrawn website access is reported and can be granted again', async ({
  firefox,
  rpc,
  route,
}) => {
  await rpc('addLocalProfile', { name: 'access', text: PROFILE });
  expect(await route('www.site.test')).toBe('http-a');

  // Firefox stops asking the extension, so the only remedy is to say so.
  await firefox.revokeSiteAccess();
  await expect.poll(async () => (await rpc<Status>('getStatus')).siteAccess).toBe('unrouted');
  expect(await route('www.site.test')).toBe('direct');
  expect((await rpc<Status>('getStatus')).lastApply.error).toBeTruthy();
  await expect(rpc('testGroup', {})).rejects.toThrow('need an active proxy');

  const popup = await firefox.openExtensionPage('popup.html');
  const text = () => firefox.evaluate<string>(popup, 'document.body.innerText');
  await expect.poll(text).toContain('Firefox opens the others directly');
  expect(await text()).toContain('Not active');

  const options = await firefox.openExtensionPage('options.html#profiles');
  await firefox.click(options, '[data-testid=site-access] button');
  await firefox.acceptPrompt();
  await expect.poll(async () => (await rpc<Status>('getStatus')).siteAccess).toBe('all');
  await expect.poll(() => route('www.site.test')).toBe('http-a');
  await expect.poll(text).not.toContain('Firefox opens the others directly');
});
