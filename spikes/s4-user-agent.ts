// S4 tests custom subscription User-Agent values such as clash.meta and whether DNR can modify headers on extension requests.
// Also test the identity module’s use of DNR to rewrite Accept-Language consistently.
import { PORTS } from '../tests/e2e/servers/index.ts';
import { buildPac, type SpikeEnv } from './lib.ts';

const SUB = `http://sub.test:${PORTS.origin}/echo`;

interface Echo {
  headers: Record<string, string>;
}

async function fetchEcho(env: SpikeEnv, init: Record<string, unknown> = {}) {
  const r = await env.call<{ ok: boolean; body?: string; error?: string }>('timedFetch', SUB, init);
  if (!r.ok || !r.body) return { error: r.error };
  const echo = JSON.parse(r.body) as Echo;
  return {
    userAgent: echo.headers['user-agent'],
    acceptLanguage: echo.headers['accept-language'],
  };
}

const uaRule = (id: number, condition: Record<string, unknown>) => ({
  id,
  priority: 1,
  action: {
    type: 'modifyHeaders',
    requestHeaders: [{ header: 'user-agent', operation: 'set', value: 'clash.meta' }],
  },
  condition: { urlFilter: '||sub.test^', resourceTypes: ['xmlhttprequest', 'other'], ...condition },
});

export async function run(env: SpikeEnv) {
  await env.call('setPac', buildPac({ hit: 'DIRECT', miss: 'DIRECT' }));
  await env.call('setDynamicRules', []);
  const result: Record<string, unknown> = {};

  result.baseline = await fetchEcho(env);
  result.fetchHeader = await fetchEcho(env, { headers: { 'User-Agent': 'clash.meta' } });

  await env.call('setDynamicRules', [uaRule(1, {})]);
  result.dnrNoCondition = await fetchEcho(env);

  await env.call('setDynamicRules', []);
  await env.call('setSessionRules', [uaRule(2, { tabIds: [-1] })]);
  result.sessionRuleTabIdNone = await fetchEcho(env);
  await env.call('setSessionRules', []);

  await env.call('setDynamicRules', [uaRule(3, { initiatorDomains: [env.extensionId] })]);
  result.dnrInitiatorExtension = await fetchEcho(env);

  // Apply the same Accept-Language header to navigations and subresources.
  await env.call('setDynamicRules', [
    {
      id: 10,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'accept-language', operation: 'set', value: 'ja-JP,ja;q=0.9' }],
      },
      condition: {
        resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'other'],
      },
    },
  ]);
  const page = await env.newPage();
  await page.goto(`http://site.test:${PORTS.origin}/echo`);
  const echo = JSON.parse((await page.textContent('body')) ?? '{}') as Echo;
  result.acceptLanguageOnNavigation = echo.headers['accept-language'];
  await page.close();
  await env.call('setDynamicRules', []);
  return result;
}
