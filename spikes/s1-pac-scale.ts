// S1 measures PAC size and performance with about 110,000 geosite:cn entries and 9,700 geoip:cn ranges.
import { existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import type { ExtensionChannel } from '../tests/e2e/launch.ts';
import { PORTS, type TestNetwork } from '../tests/e2e/servers/index.ts';
import {
  buildPac,
  CACHE_DIR,
  download,
  launchSpikeBrowser,
  makeEnv,
  rng,
  summarize,
} from './lib.ts';

const BASE = 'https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo';
const PROXY = `PROXY 127.0.0.1:${PORTS.httpA}`;

interface DomainList {
  suffix: string[];
  exact: string[];
  skipped: string[];
}

/** In mihomo domain lists, `+.a.com` includes the apex and subdomains, `.a.com` matches only subdomains and `a.com` matches exactly. */
function parseDomainList(text: string): DomainList {
  const out: DomainList = { suffix: [], exact: [], skipped: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('+.')) out.suffix.push(line.slice(2).toLowerCase());
    else if (line.startsWith('.')) out.suffix.push(line.slice(1).toLowerCase());
    else if (/^[a-z0-9.-]+$/i.test(line)) out.exact.push(line.toLowerCase());
    else out.skipped.push(line);
  }
  return out;
}

function parseCidr4(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(raw.trim());
    if (!m) continue;
    const ip = ((+m[1]! << 24) >>> 0) + (+m[2]! << 16) + (+m[3]! << 8) + +m[4]!;
    const bits = +m[5]!;
    const size = 2 ** (32 - bits);
    const start = Math.floor(ip / size) * size;
    ranges.push([start, start + size - 1]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

async function loadData() {
  const dir = join(CACHE_DIR, 'rules');
  const [cn, gfw, cnIp] = await Promise.all([
    download(`${BASE}/geosite/cn.list`, join(dir, 'geosite-cn.list')),
    download(`${BASE}/geosite/gfw.list`, join(dir, 'geosite-gfw.list')),
    download(`${BASE}/geoip/cn.list`, join(dir, 'geoip-cn.list')),
  ]);
  return { cn: parseDomainList(cn), gfw: parseDomainList(gfw), cnIp: parseCidr4(cnIp) };
}

function makePacs(data: Awaited<ReturnType<typeof loadData>>) {
  return {
    tiny: buildPac({ hit: 'DIRECT', miss: PROXY, suffix: ['baidu.com', 'qq.com'] }),
    gfw: buildPac({ hit: 'DIRECT', miss: PROXY, suffix: data.gfw.suffix, exact: data.gfw.exact }),
    cn: buildPac({
      hit: 'DIRECT',
      miss: PROXY,
      suffix: data.cn.suffix,
      exact: data.cn.exact,
      cidr4: data.cnIp,
    }),
  };
}

/** Measure PAC startup and per-match latency in Node. The browser PAC engine also uses V8. */
function benchInNode(name: string, pac: string, data: Awaited<ReturnType<typeof loadData>>) {
  const random = rng(42);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;
  const hosts: string[] = [];
  for (let i = 0; i < 200_000; i++) {
    const r = random();
    if (r < 0.4 && data.cn.suffix.length) hosts.push(`w${i % 97}.${pick(data.cn.suffix)}`);
    else if (r < 0.5 && data.cn.exact.length) hosts.push(pick(data.cn.exact));
    else if (r < 0.9) hosts.push(`h${i}.site${i % 1000}.example-${i % 7}.org`);
    else
      hosts.push(
        `${(random() * 223 + 1) | 0}.${(random() * 255) | 0}.${(random() * 255) | 0}.${(random() * 255) | 0}`,
      );
  }
  const context = vm.createContext({});
  const t0 = performance.now();
  new vm.Script(pac).runInContext(context);
  const initMs = performance.now() - t0;
  const find = (context as { FindProxyForURL: (u: string, h: string) => string }).FindProxyForURL;
  for (let i = 0; i < 20_000; i++) find(`http://${hosts[i]}/`, hosts[i]!); // Warm up V8.
  const batch = 1_000;
  const perBatchUs: number[] = [];
  const t1 = performance.now();
  for (let i = 0; i < hosts.length; i += batch) {
    const b0 = performance.now();
    for (let j = i; j < i + batch; j++) find(`http://${hosts[j]}/`, hosts[j]!);
    perBatchUs.push(((performance.now() - b0) * 1000) / batch);
  }
  const meanUs = ((performance.now() - t1) * 1000) / hosts.length;
  return {
    name,
    bytes: Buffer.byteLength(pac),
    initMs: Math.round(initMs * 10) / 10,
    meanUs: Math.round(meanUs * 1000) / 1000,
    batchUs: summarize(perBatchUs),
  };
}

export async function nodeBench() {
  const data = await loadData();
  const pacs = makePacs(data);
  return {
    data: {
      cnSuffix: data.cn.suffix.length,
      cnExact: data.cn.exact.length,
      cnSkipped: data.cn.skipped.slice(0, 5),
      gfwSuffix: data.gfw.suffix.length,
      gfwExact: data.gfw.exact.length,
      cnIpv4Ranges: data.cnIp.length,
    },
    pacs: Object.entries(pacs).map(([name, pac]) => benchInNode(name, pac, data)),
  };
}

/** Measure PAC installation, first and repeat request latency, and recovery after a browser restart. */
export async function browserBench(net: TestNetwork, channel: ExtensionChannel) {
  const data = await loadData();
  const pacs = makePacs(data);
  const pickHit = (suffixes: string[], preferred: string) =>
    suffixes.includes(preferred) ? `www.${preferred}` : `x.${suffixes[0]}`;
  const hitHosts: Record<string, string> = {
    tiny: 'www.baidu.com',
    gfw: pickHit(data.gfw.suffix, 'google.com'),
    cn: pickHit(data.cn.suffix, 'baidu.com'),
  };
  const missHost = 'www.example-not-in-list.org';
  const url = (host: string, i: number) => `http://${host}:${PORTS.origin}/s1?i=${i}`;

  const profile = join(CACHE_DIR, 'profile-s1');
  if (existsSync(profile)) rmSync(profile, { recursive: true, force: true });

  const results: Record<string, unknown> = {};
  let launched = await launchSpikeBrowser(channel, profile);
  try {
    const env = makeEnv(launched.context, launched.extensionId, net, channel);
    for (const [name, pac] of Object.entries(pacs)) {
      const hitHost = hitHosts[name]!;
      const setMs = await env.call<number>('setPac', pac);
      type F = { ok: boolean; ms: number; route: string | null; error?: string };
      const firstHit = await env.call<F>('timedFetch', url(hitHost, 0));
      const firstMiss = await env.call<F>('timedFetch', url(missHost, 0));
      const hits: number[] = [];
      const misses: number[] = [];
      let wrong = 0;
      for (let i = 1; i <= 10; i++) {
        const h = await env.call<F>('timedFetch', url(hitHost, i));
        const m = await env.call<F>('timedFetch', url(missHost, i));
        hits.push(h.ms);
        misses.push(m.ms);
        if (h.route !== 'direct' || m.route !== 'http-a') wrong++;
      }
      results[name] = {
        hitHost,
        bytes: Buffer.byteLength(pac),
        setMs: Math.round(setMs),
        firstHit: { route: firstHit.route, ms: Math.round(firstHit.ms), error: firstHit.error },
        firstMiss: { route: firstMiss.route, ms: Math.round(firstMiss.ms), error: firstMiss.error },
        hitMs: summarize(hits),
        missMs: summarize(misses),
        wrongRoutes: wrong,
      };
    }
    results.summaryAfterCn = await env.call('proxySummary');
  } finally {
    await launched.context.close();
  }

  const prefSize = (file: string) => {
    const path = join(profile, 'Default', file);
    return existsSync(path) ? statSync(path).size : null;
  };
  results.profileFiles = {
    preferences: prefSize('Preferences'),
    securePreferences: prefSize('Secure Preferences'),
  };

  // Restart with the same profile to check whether the PAC persists and how long it takes to become active.
  const t0 = performance.now();
  launched = await launchSpikeBrowser(channel, profile);
  try {
    const env = makeEnv(launched.context, launched.extensionId, net, channel);
    const readyMs = performance.now() - t0;
    type F = { ms: number; route: string | null; error?: string };
    const summary = await env.call<{ pacLength: number }>('proxySummary');
    const first = await env.call<F>('timedFetch', url(missHost, 99));
    // Simulate the startup check and measure the cost of reapplying the PAC when settings are lost.
    let reapply: Record<string, unknown> | undefined;
    if (summary.pacLength === 0) {
      const setMs = await env.call<number>('setPac', pacs.cn);
      const firstHit = await env.call<F>('timedFetch', url(hitHosts.cn!, 100));
      const firstMiss = await env.call<F>('timedFetch', url(missHost, 100));
      reapply = {
        setMs: Math.round(setMs),
        firstHit: { route: firstHit.route, ms: Math.round(firstHit.ms) },
        firstMiss: { route: firstMiss.route, ms: Math.round(firstMiss.ms) },
      };
    }
    results.restart = {
      extensionReadyMs: Math.round(readyMs),
      summary,
      firstRequest: { route: first.route, ms: Math.round(first.ms), error: first.error },
      reapply,
      note:
        channel === 'chromium'
          ? 'The browser profile retained the extension'
          : 'Edge and Chrome reload the same extension path over CDP and preserve its ID. Installed extensions may behave differently after a restart.',
    };
  } finally {
    await launched.context.close();
  }
  return results;
}
