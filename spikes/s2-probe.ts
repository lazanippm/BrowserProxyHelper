// S2 uses a token in each latency probe URL to route the request through a specific proxy in the PAC.
import { CREDENTIALS, PORTS } from '../tests/e2e/servers/index.ts';
import { buildPac, summarize, type SpikeEnv } from './lib.ts';

interface FetchResult {
  ok: boolean;
  status?: number;
  ms: number;
  route?: string | null;
  error?: string;
}

const NODES = [
  { token: 'n1', pac: `PROXY 127.0.0.1:${PORTS.httpA}`, expect: 'http-a' },
  { token: 'n2', pac: `PROXY 127.0.0.1:${PORTS.httpAuth}`, expect: 'http-auth' },
  { token: 'n3', pac: `HTTPS 127.0.0.1:${PORTS.httpsAuth}`, expect: 'https-auth' },
  { token: 'n4', pac: `SOCKS5 127.0.0.1:${PORTS.socks}`, expect: 'socks' },
  { token: 'n5', pac: `PROXY 127.0.0.1:${PORTS.dead}`, expect: null },
];

const probeUrl = (token: string, i: number) =>
  `http://www.gstatic.com:${PORTS.origin}/generate_204?__ph_probe=${token}&r=${i}`;

export async function run(env: SpikeEnv) {
  const pac = buildPac({
    probe: Object.fromEntries(NODES.map((n) => [n.token, n.pac])),
    hit: 'DIRECT',
    miss: 'DIRECT',
  });
  await env.call('setPac', pac);
  await env.call('setCredentials', {
    [`127.0.0.1:${PORTS.httpAuth}`]: CREDENTIALS,
    [`127.0.0.1:${PORTS.httpsAuth}`]: CREDENTIALS,
  });

  // Run five sequential probes per proxy to compare the first connection with reused connections.
  const sequential: Record<string, unknown> = {};
  for (const node of NODES) {
    const runs: FetchResult[] = [];
    for (let i = 0; i < 5; i++) {
      runs.push(await env.call<FetchResult>('timedFetch', probeUrl(node.token, i), {}, 5_000));
    }
    sequential[node.token] = {
      node: node.pac,
      expect: node.expect,
      routes: runs.map((r) => r.route ?? r.error?.slice(0, 60)),
      status: runs.map((r) => r.status ?? null),
      firstMs: Math.round(runs[0]!.ms),
      laterMs: summarize(runs.slice(1).map((r) => r.ms)),
    };
  }

  // Send 20 probes and five ordinary requests concurrently to detect misrouting.
  const alive = NODES.filter((n) => n.expect);
  const jobs = Array.from({ length: 20 }, (_, i) => alive[i % alive.length]!).map((node, i) =>
    env
      .call<FetchResult>('timedFetch', probeUrl(node.token, 100 + i))
      .then((r) => ({ expect: node.expect, got: r.route ?? null })),
  );
  const plain = Array.from({ length: 5 }, (_, i) =>
    env
      .call<FetchResult>(
        'timedFetch',
        `http://www.gstatic.com:${PORTS.origin}/generate_204?plain=${i}`,
      )
      .then((r) => ({ expect: 'direct', got: r.route ?? null })),
  );
  const concurrent = await Promise.all([...jobs, ...plain]);
  const mismatches = concurrent.filter((c) => c.expect !== c.got);

  return {
    sequential,
    concurrent: { total: concurrent.length, mismatches },
    authLog: (await env.call<Array<{ action: string; challenger: string }>>('takeAuthLog')).map(
      (e) => `${e.action}@${e.challenger}`,
    ),
  };
}
