/**
 * RequestLog stores recent requests in a ring buffer (ARCHITECTURE §7).
 * Save the route in use at request time, even if the node changes later. Add hints to failures (diagnose.ts).
 * Observe requests passively. The in-memory log clears when the service worker restarts.
 */
import { hostOf, registrableDomain } from '@proxyhelper/core';
import type { FailureHint, LogEntryView, SiteProblem, SiteView } from '../messaging/contract.ts';
import type { PlatformPorts, RequestEvent } from '../platform/ports.ts';
import { diagnoseFailure, firstProxy, proxyKey } from './diagnose.ts';
import type { Engine, EngineState } from './engine.ts';
import type { ProxyAuthTracker } from './proxy-auth.ts';
import { routeView } from './views.ts';

/** Ignore cancellations, blocks by other extensions and similar errors. */
const BENIGN_ERRORS = new Set([
  'net::ERR_ABORTED',
  'net::ERR_BLOCKED_BY_CLIENT',
  'NS_BINDING_ABORTED',
]);

/** The popup is no place for more. The log has them all. */
const MAX_PROBLEMS = 30;

type Route = LogEntryView['route'];
type PageStats = Pick<SiteView, 'requests' | 'failures' | 'blocked' | 'lastFailure'> & {
  problems: Array<Omit<SiteProblem, 'siteRule' | 'temporary'>>;
  /** Exit of the page and the route it was expected on. */
  page?: Pick<LogEntryView, 'otherExit' | 'route'>;
};

interface LoggedRequest extends RequestEvent {
  /** Save the route at request time. For events before engine startup, use current routing when reading the log. */
  route?: Route;
  otherExit?: string;
  hint?: FailureHint;
}

function routeOf(state: EngineState, { url, incognito }: RequestEvent): Route {
  if (!state.settings.enabled || state.applyError) {
    return { kind: 'unrouted', rule: null, origin: null, target: null, via: [], pac: '' };
  }
  const e = routeView(state, url, incognito);
  return {
    kind: e.kind,
    rule: e.rule,
    origin: e.origin,
    target: e.target,
    via: e.via,
    pac: e.pac,
  };
}

/** Name the exit of a finished request if the browser did not use the first one of its route. */
function otherExitOf(
  { effective: { groups, proxies } }: EngineState,
  { kind, via, pac }: Route,
  { outcome, fromCache, proxy }: RequestEvent,
): string | undefined {
  if (kind === 'unrouted' || outcome === 'error' || fromCache || proxy === undefined) return;
  const used = proxy && proxyKey(proxy.host, proxy.port);
  if (used === (firstProxy(pac)?.key ?? null)) return;
  if (!used) return 'DIRECT';
  // Several proxies can share an address. The browser tries only members of the last group.
  const members = groups.get(via.at(-2) ?? '')?.members ?? [];
  const name = [...members, ...proxies.keys()].find((candidate) => {
    const { usable, proxy: config } = proxies.get(candidate) ?? {};
    return usable && config && proxyKey(String(config.server), Number(config.port)) === used;
  });
  return name ?? used;
}

export class RequestLog {
  private entries: LoggedRequest[] = [];
  private enabled = true;
  private state: EngineState | null = null;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  /** Start time of the latest navigation in each tab. */
  private readonly navigationStart = new Map<number, number>();

  constructor(
    private readonly ports: PlatformPorts,
    private readonly engine: Engine,
    private readonly auth: ProxyAuthTracker,
    private readonly max = 1000,
  ) {
    // The worker calls this constructor at startup to register listeners synchronously.
    ports.requests.onRequest((event) => this.add(event));
    engine.onChange((state) => {
      this.state = state;
      this.enabled = state.settings.requestLog;
    });
  }

  isFailure(event: RequestEvent): boolean {
    return event.outcome === 'error' && !BENIGN_ERRORS.has(event.error ?? '');
  }

  private add(event: RequestEvent): void {
    if (event.type === 'main_frame') this.navigationStart.set(event.tabId, event.time - 1);
    if (!this.enabled) return;
    const entry: LoggedRequest = { ...event };
    const state = this.state;
    if (state) {
      entry.route = routeOf(state, event);
      const otherExit = otherExitOf(state, entry.route, event);
      if (otherExit) entry.otherExit = otherExit;
      if (this.isFailure(event)) {
        const hint = diagnoseFailure({
          error: event.error ?? '',
          time: event.time,
          route: entry.route,
          hasCredentials: (key) => state.credentials.has(key),
          auth: (key) => this.auth.get(key),
          preemptiveAuth: this.ports.auth.preemptive,
        });
        if (hint) entry.hint = hint;
      }
    }
    this.entries.push(entry);
    if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = null;
      this.ports.broadcast({ kind: 'ph-event', type: 'log-changed' });
    }, 1000);
  }

  /** Requests and what went wrong with them since the tab last navigated. */
  async stats(tabId: number): Promise<PageStats> {
    const state = await this.engine.state();
    const since = this.navigationStart.get(tabId) ?? 0;
    const result: PageStats = { requests: 0, failures: 0, blocked: 0, problems: [] };
    const problems = new Map<string, PageStats['problems'][number]>();
    let last: LoggedRequest | undefined;
    for (const entry of this.entries) {
      if (entry.tabId !== tabId || entry.time < since) continue;
      result.requests++;
      if (entry.type === 'main_frame' && entry.route) {
        const { route, otherExit } = entry;
        result.page = { route, otherExit };
      }
      if (!this.isFailure(entry)) continue;
      const blocked = entry.hint?.key === 'blocked';
      const kind = blocked ? 'blocked' : 'failures';
      result[kind]++;
      // Prefer failures with a diagnostic hint. A blocked request matters only if it is the page.
      const page = entry.type === 'main_frame';
      if ((!blocked || page) && (!last || entry.hint || !last.hint)) last = entry;
      const domain = registrableDomain(hostOf(entry.url));
      const known = problems.get(domain) ?? { domain, failures: 0, blocked: 0 };
      // Move the domain to the end, so the order follows the latest request.
      problems.delete(domain);
      problems.set(domain, {
        ...known,
        [kind]: known[kind] + 1,
        error: entry.error ?? '',
        route: entry.route ?? routeOf(state, entry),
      });
    }
    result.problems = [...problems.values()]
      .reverse()
      .sort((a, b) => b.failures - a.failures)
      .slice(0, MAX_PROBLEMS);
    if (last) {
      const page = last.type === 'main_frame';
      result.lastFailure = { url: last.url, error: last.error ?? '', page };
      if (last.hint) result.lastFailure.hint = last.hint;
    }
    return result;
  }

  /** List requests, newest first. Those from private windows appear only when asked for their tab. */
  async list(filter: {
    tabId?: number;
    failuresOnly?: boolean;
    search?: string;
    limit?: number;
  }): Promise<LogEntryView[]> {
    const state = await this.engine.state();
    const search = filter.search?.trim().toLowerCase();
    const out: LogEntryView[] = [];
    for (let i = this.entries.length - 1; i >= 0 && out.length < (filter.limit ?? 300); i--) {
      const entry = this.entries[i]!;
      if (filter.tabId === undefined ? entry.incognito : entry.tabId !== filter.tabId) continue;
      if (filter.failuresOnly && !this.isFailure(entry)) continue;
      if (search && !entry.url.toLowerCase().includes(search)) continue;
      const { route, ...rest } = entry;
      out.push({ ...rest, host: hostOf(entry.url), route: route ?? routeOf(state, entry) });
    }
    return out;
  }

  clear(tabId?: number): void {
    this.entries = tabId === undefined ? [] : this.entries.filter((e) => e.tabId !== tabId);
    this.ports.broadcast({ kind: 'ph-event', type: 'log-changed' });
  }
}
