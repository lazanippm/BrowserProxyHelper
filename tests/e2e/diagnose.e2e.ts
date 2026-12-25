// Log the proxy used for each failed request and diagnose common issues such as missing authentication challenges.
import { CREDENTIALS, PORTS } from './servers/index.ts';
import { expect, test, type RpcCaller } from './fixtures.ts';

const PROFILE = `
proxies:
  - { name: Strict auth, type: http, server: 127.0.0.1, port: ${PORTS.httpStrict}, username: ${CREDENTIALS.username}, password: ${CREDENTIALS.password} }
  - { name: Wrong password, type: http, server: 127.0.0.1, port: ${PORTS.httpWrong}, username: ${CREDENTIALS.username}, password: wrong }
  - { name: Dead, type: http, server: 127.0.0.1, port: ${PORTS.dead} }
  - { name: Healthy, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Strict auth, Wrong password, Dead, Healthy] }
rules:
  - DOMAIN-SUFFIX,blocked.test,REJECT
  - MATCH,PROXY
`;

interface LogEntry {
  url: string;
  error?: string;
  statusCode?: number;
  route: { via: string[] };
  hint?: { key: string; params: Record<string, string> };
}

const failure = async (rpc: RpcCaller, host: string) =>
  (await rpc<LogEntry[]>('getLog', { failuresOnly: true, search: host }))[0];

test('A 403 without an authentication challenge produces a hint and logs the proxy in use', async ({
  context,
  rpc,
  extensionPage,
}) => {
  await rpc('addLocalProfile', { name: 'diagnose', text: PROFILE });
  await rpc('selectProxy', { group: 'PROXY', proxy: 'Strict auth' });
  const page = await context.newPage();
  await page.bringToFront();
  await page.goto(`https://www.strict.test:${PORTS.origin}/`).catch(() => undefined);

  await expect
    .poll(async () => (await failure(rpc, 'strict.test'))?.hint?.key)
    .toBe('auth-no-challenge');
  expect(await failure(rpc, 'strict.test')).toMatchObject({
    error: 'net::ERR_TUNNEL_CONNECTION_FAILED',
    route: { via: ['PROXY', 'Strict auth'] },
    hint: { params: { node: 'Strict auth', proxy: `127.0.0.1:${PORTS.httpStrict}` } },
  });

  // The popup shows the most recent failure for the current site.
  const site = await rpc<{ lastFailure?: { hint?: { key: string } } }>('getSite');
  expect(site.lastFailure?.hint?.key).toBe('auth-no-challenge');

  // Changing proxies must leave the original route in the log.
  await rpc('selectProxy', { group: 'PROXY', proxy: 'Healthy' });
  expect((await failure(rpc, 'strict.test'))?.route.via).toEqual(['PROXY', 'Strict auth']);

  // The request log in Settings also shows the hint.
  await extensionPage.goto(extensionPage.url().replace(/#.*$/, '#log'));
  await expect(extensionPage.getByTestId('log-hint').first()).toContainText('407');
  await page.close();
});

test('Hints distinguish rejected credentials, unreachable proxies and blocked requests', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'diagnose', text: PROFILE });
  const page = await context.newPage();
  const hintFor = async (host: string) => (await failure(rpc, host))?.hint?.key;

  await rpc('selectProxy', { group: 'PROXY', proxy: 'Wrong password' });
  await page.goto(`https://www.wrong.test:${PORTS.origin}/`).catch(() => undefined);
  await expect.poll(() => hintFor('wrong.test')).toBe('auth-rejected');

  await rpc('selectProxy', { group: 'PROXY', proxy: 'Dead' });
  await page.goto(`http://www.dead.test:${PORTS.origin}/`).catch(() => undefined);
  await expect.poll(() => hintFor('dead.test')).toBe('proxy-unreachable');

  await page.goto(`http://www.blocked.test:${PORTS.origin}/`).catch(() => undefined);
  await expect.poll(() => hintFor('blocked.test')).toBe('blocked');
  await page.close();
});
