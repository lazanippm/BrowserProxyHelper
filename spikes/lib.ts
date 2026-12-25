// Shared experiment helpers. Node strips types at runtime. The build, linter and CI skip this file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import {
  findServiceWorker,
  launchWithExtension,
  type ExtensionChannel,
} from '../tests/e2e/launch.ts';
import { TEST_BROWSER_ARGS, type TestNetwork } from '../tests/e2e/servers/index.ts';

export const SPIKES_DIR = fileURLToPath(new URL('.', import.meta.url));
export const CACHE_DIR = join(SPIKES_DIR, '.cache');
export const EXT_DIR = join(SPIKES_DIR, 'ext');

export interface SpikeEnv {
  context: BrowserContext;
  extensionId: string;
  net: TestNetwork;
  channel: ExtensionChannel;
  /** Call a function on globalThis.ph in spikes/ext/sw.js. */
  call<T = unknown>(fn: string, ...args: unknown[]): Promise<T>;
  newPage(): Promise<Page>;
}

export async function launchSpikeBrowser(channel: ExtensionChannel, userDataDir = '') {
  return launchWithExtension({
    extensionDir: EXT_DIR,
    channel,
    userDataDir,
    args: TEST_BROWSER_ARGS,
  });
}

export function makeEnv(
  context: BrowserContext,
  extensionId: string,
  net: TestNetwork,
  channel: ExtensionChannel,
): SpikeEnv {
  return {
    context,
    extensionId,
    net,
    channel,
    async call<T>(fn: string, ...args: unknown[]): Promise<T> {
      const worker = await findServiceWorker(context, extensionId);
      return worker.evaluate(([name, params]) => globalThis.ph[name](...params), [
        fn,
        args,
      ] as const) as Promise<T>;
    },
    newPage: () => context.newPage(),
  };
}

/** Download and cache text files such as rule sets. */
export async function download(url: string, file: string): Promise<string> {
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  const text = await response.text();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return text;
}

export function summarize(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const round = (v: number | undefined) => (v === undefined ? null : Math.round(v * 100) / 100);
  return {
    n: values.length,
    min: round(sorted[0]),
    median: round(pick(0.5)),
    p95: round(pick(0.95)),
    max: round(sorted[sorted.length - 1]),
  };
}

/** Reproducible pseudorandom numbers from mulberry32. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PacInput {
  /** Exact host to return value. Check these entries first. */
  hosts?: Record<string, string>;
  /** Latency probe token to return value, for http:// URLs only. */
  probe?: Record<string, string>;
  /** Return value when one of the sets below matches. */
  hit?: string;
  /** Return value when no rule matches. */
  miss?: string;
  suffix?: string[];
  exact?: string[];
  /** Sorted, merged IPv4 ranges with inclusive endpoints [start, end]. */
  cidr4?: Array<[number, number]>;
}

/** Embed JSON in the test PAC and follow ARCHITECTURE §5.3 for table lookups, label-by-label suffix matching and binary search over ranges. */
export function buildPac(input: PacInput): string {
  const toSet = (list: string[] = []) => {
    const obj: Record<string, 1> = {};
    for (const item of list) obj[item] = 1;
    return obj;
  };
  const cidr = input.cidr4 ?? [];
  return `var HIT = ${JSON.stringify(input.hit ?? 'DIRECT')};
var MISS = ${JSON.stringify(input.miss ?? 'DIRECT')};
var H = ${JSON.stringify(input.hosts ?? {})};
var P = ${JSON.stringify(input.probe ?? {})};
var S = ${JSON.stringify(toSet(input.suffix))};
var E = ${JSON.stringify(toSet(input.exact))};
var A = ${JSON.stringify(cidr.map((r) => r[0]))};
var B = ${JSON.stringify(cidr.map((r) => r[1]))};
var has = Object.prototype.hasOwnProperty;
function ip4(h) {
  var m = /^(\\d+)\\.(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(h);
  if (!m) return -1;
  return (+m[1]) * 16777216 + (+m[2]) * 65536 + (+m[3]) * 256 + (+m[4]);
}
function inRanges(n) {
  var lo = 0, hi = A.length - 1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (n < A[mid]) hi = mid - 1;
    else if (n > B[mid]) lo = mid + 1;
    else return true;
  }
  return false;
}
function FindProxyForURL(url, host) {
  host = host.toLowerCase();
  if (has.call(H, host)) return H[host];
  if (url.substring(0, 7) === "http://") {
    var i = url.indexOf("__ph_probe=");
    if (i > 0) {
      var token = url.substring(i + 11).split("&")[0];
      if (has.call(P, token)) return P[token];
    }
  }
  if (has.call(E, host)) return HIT;
  var h = host;
  for (;;) {
    if (has.call(S, h)) return HIT;
    var dot = h.indexOf(".");
    if (dot < 0) break;
    h = h.substring(dot + 1);
  }
  var n = ip4(host);
  if (n >= 0 && inRanges(n)) return HIT;
  return MISS;
}
`;
}

export function writeJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2));
}
