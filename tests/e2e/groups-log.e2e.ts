// M4 end-to-end tests cover failover, request logging and failure counts.
import { PORTS } from './servers/index.ts';
import { expect, test } from './fixtures.ts';

const PROFILE = `
proxies:
  - { name: Dead, type: http, server: 127.0.0.1, port: ${PORTS.dead} }
  - { name: Healthy, type: http, server: 127.0.0.1, port: ${PORTS.httpA} }
proxy-groups:
  - { name: Failover, type: fallback, url: 'http://cp.test:${PORTS.origin}/generate_204', interval: 300, proxies: [Dead, Healthy] }
rules:
  - DOMAIN-SUFFIX,fb.test,Failover
  - DOMAIN-SUFFIX,blocked.test,REJECT
  - MATCH,DIRECT
`;

interface GroupStatus {
  groups: Array<{
    name: string;
    now: string | null;
    members: Array<{ name: string; alive?: boolean }>;
  }>;
}

test('The browser falls back to the next proxy and health checks prioritize reachable proxies', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'fallback', text: PROFILE });
  const page = await context.newPage();
  // Before the first probe, the PAC lists Dead then Healthy. The browser retries with Healthy if Dead is unreachable.
  await page.goto(`http://www.fb.test:${PORTS.origin}/echo`);
  expect(JSON.parse((await page.textContent('body')) ?? '{}')).toMatchObject({ route: 'http-a' });

  const status = await rpc<GroupStatus>('testGroup', { group: 'Failover' });
  const group = status.groups.find((g) => g.name === 'Failover')!;
  expect(group.now).toBe('Healthy');
  expect(group.members.find((m) => m.name === 'Dead')?.alive).toBe(false);
  const explanation = await rpc<{ pac: string }>('explain', { url: 'http://www.fb.test/' });
  expect(explanation.pac).toBe(`PROXY 127.0.0.1:${PORTS.httpA}; PROXY 127.0.0.1:${PORTS.dead}`);
  await page.close();
});

test('A site rule added from the request log says what changed and can be undone', async ({
  context,
  extensionId,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'log-rule', text: PROFILE });
  await rpc('setSiteRule', { domain: 'example.test', action: 'reject' });
  await rpc('setSiteRule', { domain: 'example.test', action: 'direct' });
  const page = await context.newPage();
  await page.goto(`http://www.example.test:${PORTS.origin}/echo`);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#log`);
  const row = options
    .getByRole('row')
    .filter({ hasText: 'www.example.test' })
    .filter({ hasText: '/echo' });
  await expect(row).toContainText('Page');
  await row.hover();
  await row.getByRole('button', { name: 'Always proxy' }).click();
  const notice = options.getByTestId('log-notice');
  await expect(notice).toContainText('example.test and its subdomains always use the proxy');
  const rules = async () => (await rpc<{ siteRules: unknown[] }>('getOverlay')).siteRules;
  expect(await rules()).toEqual([{ domain: 'example.test', action: 'proxy' }]);
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect(notice).toBeEmpty();
  expect(await rules()).toEqual([{ domain: 'example.test', action: 'direct' }]);
  await options.close();
  await page.close();
});

test('The request log records requests, explains matching rules and counts failures', async ({
  context,
  rpc,
}) => {
  await rpc('addLocalProfile', { name: 'log', text: PROFILE });
  const page = await context.newPage();
  await page.goto(`http://www.fb.test:${PORTS.origin}/echo?log=1`);
  await page.goto(`http://ad.blocked.test:${PORTS.origin}/x`).catch(() => undefined);

  await expect
    .poll(
      async () => (await rpc<Array<{ url: string }>>('getLog', { search: 'blocked.test' })).length,
    )
    .toBeGreaterThan(0);
  const entries = await rpc<
    Array<{
      url: string;
      outcome: string;
      error?: string;
      route: { rule: string | null; via: string[] };
    }>
  >('getLog', {});
  const proxied = entries.find((e) => e.url.includes('fb.test'));
  expect(proxied?.route.rule).toBe('DOMAIN-SUFFIX,fb.test,Failover');
  const blocked = entries.find((e) => e.url.includes('blocked.test'));
  expect(blocked).toMatchObject({
    outcome: 'error',
    route: { rule: 'DOMAIN-SUFFIX,blocked.test,REJECT' },
  });
  expect(blocked?.error).toContain('ERR_PROXY_CONNECTION_FAILED');

  const failures = await rpc<unknown[]>('getLog', { failuresOnly: true });
  expect(failures.length).toBeGreaterThan(0);
  await page.close();
});
