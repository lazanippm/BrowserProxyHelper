/**
 * Pure health-check helpers for probe URLs, url-test selection with tolerance and fallback ordering
 * (ARCHITECTURE §5.6, ADR-006 and ADR-018).
 */
import type { Platform } from '../model/types.ts';
import { parseExpectedStatus } from '../util/ports.ts';

export interface HealthRecord {
  /** Latency in milliseconds, or null on failure. */
  delay: number | null;
  alive: boolean;
  testedAt: number;
  /** A timeout or an unexpected HTTP status. Absent if there was no answer at all. */
  failure?: 'timeout' | number;
}

export type HealthMap = Record<string, HealthRecord | undefined>;

/** Chromium hides HTTPS paths and queries from PAC scripts, so probes require HTTP. */
export function testUrlFor(url: string, platform: Platform): string {
  if (platform === 'chromium' && /^https:\/\//i.test(url))
    return `http://${url.slice('https://'.length)}`;
  return url;
}

/**
 * Decide which answers prove that the proxy works. mihomo accepts any status by default because it opens a tunnel
 * for each test. Browsers send HTTP tests to the proxy itself, so its refusal or a page about an expired plan
 * looks like an answer from the test site. Expect 204 from addresses made to return it.
 */
export function expectedStatus(
  testUrl: string,
  configured: string | number | undefined,
): (status: number) => boolean {
  const predicate = parseExpectedStatus(configured);
  if (configured !== undefined && configured !== '' && predicate) return predicate;
  if (/^[^?#]*\/generate_204\/?(?:[?#]|$)/i.test(testUrl)) return (status) => status === 204;
  return (status) => status !== 407;
}

/** Append the probe token and a cache buster to the test URL. */
export function probeUrl(testUrl: string, token: string, nonce: string | number): string {
  const hash = testUrl.indexOf('#');
  const base = hash >= 0 ? testUrl.slice(0, hash) : testUrl;
  return `${base}${base.includes('?') ? '&' : '?'}__ph_probe=${token}&_=${nonce}`;
}

/** Sort healthy proxies by latency, then untested proxies in original order, then failed proxies. */
export function orderByDelay(members: string[], health: HealthMap): string[] {
  const alive = members
    .filter((m) => health[m]?.alive)
    .sort((a, b) => (health[a]!.delay ?? Infinity) - (health[b]!.delay ?? Infinity));
  const unknown = members.filter((m) => !health[m]);
  const dead = members.filter((m) => health[m] && !health[m].alive);
  return [...alive, ...unknown, ...dead];
}

/** Keep the configured order within each fallback tier of healthy, untested and failed proxies. */
export function orderForFallback(members: string[], health: HealthMap): string[] {
  const alive = members.filter((m) => health[m]?.alive);
  const unknown = members.filter((m) => !health[m]);
  const dead = members.filter((m) => health[m] && !health[m].alive);
  return [...alive, ...unknown, ...dead];
}

/**
 * Keep the current healthy proxy if it falls within the configured tolerance of the fastest one.
 * Otherwise use the fastest healthy proxy or the first member if no probes have run.
 */
export function pickUrlTest(
  members: string[],
  health: HealthMap,
  current: string | undefined,
  tolerance: number,
): string | undefined {
  const ordered = orderByDelay(members, health);
  const fastest = ordered[0];
  if (!fastest) return undefined;
  const fastestDelay = health[fastest]?.delay;
  if (current && members.includes(current)) {
    const record = health[current];
    if (record?.alive && record.delay !== null && fastestDelay != null) {
      if (record.delay - fastestDelay <= tolerance) return current;
    } else if (!record && !health[fastest]) {
      return current;
    }
  }
  return fastest;
}
