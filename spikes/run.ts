// Run M0 experiments with node spikes/run.ts [s1 s2 s3 s4 s5 s6].
// PH_SPIKE_BROWSER accepts msedge (default), chrome or chromium.
import { join } from 'node:path';
import type { ExtensionChannel } from '../tests/e2e/launch.ts';
import { startTestNetwork } from '../tests/e2e/servers/index.ts';
import { CACHE_DIR, launchSpikeBrowser, makeEnv, writeJson, type SpikeEnv } from './lib.ts';
import * as s1 from './s1-pac-scale.ts';
import * as s2 from './s2-probe.ts';
import * as s3 from './s3-main-world.ts';
import * as s4 from './s4-user-agent.ts';
import * as s5 from './s5-auth.ts';
import * as s6 from './s6-reject.ts';

const channel = (process.env.PH_SPIKE_BROWSER ?? 'msedge') as ExtensionChannel;
const selected = process.argv.slice(2);
const want = (name: string) => selected.length === 0 || selected.includes(name);

const results: Record<string, unknown> = {
  meta: {
    date: new Date().toISOString(),
    channel,
    node: process.version,
    platform: process.platform,
  },
};

const attempt = async (name: string, fn: () => Promise<unknown>) => {
  const t0 = performance.now();
  try {
    results[name] = await fn();
  } catch (error) {
    results[name] = { error: error instanceof Error ? error.stack : String(error) };
  }
  console.log(`[${name}] ${Math.round(performance.now() - t0)} ms`);
};

const net = await startTestNetwork({ certDir: join(CACHE_DIR, 'certs') });
try {
  if (want('s1')) await attempt('s1-node', () => s1.nodeBench());

  const inBrowser: Array<[string, (env: SpikeEnv) => Promise<unknown>]> = [
    ['s4', s4.run],
    ['s5', s5.run],
    ['s2', s2.run],
    ['s6', s6.run],
    ['s3', s3.run],
  ];
  if (inBrowser.some(([name]) => want(name))) {
    const { context, extensionId } = await launchSpikeBrowser(channel);
    const env = makeEnv(context, extensionId, net, channel);
    results.meta = {
      ...(results.meta as object),
      browserVersion: context.browser()?.version(),
      extensionId,
    };
    try {
      for (const [name, fn] of inBrowser) if (want(name)) await attempt(name, () => fn(env));
    } finally {
      await context.close();
    }
  }

  if (want('s1')) await attempt('s1-browser', () => s1.browserBench(net, channel));
} finally {
  await net.close();
}

const file = join(CACHE_DIR, `results-${channel}.json`);
writeJson(file, results);
console.log(JSON.stringify(results, null, 2));
console.log(`\nResults written to ${file}`);
