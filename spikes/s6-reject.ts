// S6 measures how quickly a blackhole proxy enforces REJECT and checks for side effects on other routes.
import { PORTS } from '../tests/e2e/servers/index.ts';
import { buildPac, summarize, type SpikeEnv } from './lib.ts';

const CANDIDATES = {
  'reject-127.test': 'PROXY 127.0.0.1:9',
  'reject-0.test': 'PROXY 0.0.0.0:9',
  'reject-v6.test': 'PROXY [::1]:9',
  'reject-https.test': 'HTTPS 127.0.0.1:9',
};

interface FetchResult {
  ok: boolean;
  ms: number;
  route?: string | null;
  error?: string;
}

export async function run(env: SpikeEnv) {
  await env.call(
    'setPac',
    buildPac({
      hosts: { ...CANDIDATES, 'ok.test': `PROXY 127.0.0.1:${PORTS.httpA}` },
      hit: 'DIRECT',
      miss: 'DIRECT',
    }),
  );
  const result: Record<string, unknown> = {};
  for (const [host, route] of Object.entries(CANDIDATES)) {
    const runs: FetchResult[] = [];
    for (let i = 0; i < 3; i++) {
      runs.push(
        await env.call<FetchResult>(
          'timedFetch',
          `http://${host}:${PORTS.origin}/x?i=${i}`,
          {},
          10_000,
        ),
      );
    }
    result[route] = {
      allFailed: runs.every((r) => !r.ok),
      ms: summarize(runs.map((r) => r.ms)),
      error: runs[0]?.error,
    };
  }

  const page = await env.newPage();
  try {
    await page.goto(`http://reject-127.test:${PORTS.origin}/page`);
    result.navigation = 'loaded (unexpected)';
  } catch (error) {
    result.navigation = String(error).split('\n')[0];
  }
  await page.close();

  const ok = await env.call<FetchResult>('timedFetch', `http://ok.test:${PORTS.origin}/x`);
  result.otherOutboundAfterwards = { route: ok.route, ms: Math.round(ok.ms) };
  return result;
}
