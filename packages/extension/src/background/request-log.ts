/**
 * RequestLog stores recent requests in a ring buffer (ARCHITECTURE §7).
 * Save the route in use at request time, even if the node changes later. Add hints to failures (diagnose.ts).
 * Observe requests passively. The in-memory log clears when the service worker restarts.
 */
import { explainUrl, hostOf } from '@proxyhelper/core';
import type { FailureHint, LogEntryView } from '../messaging/contract.ts';
import type { PlatformPorts, RequestEvent } from '../platform/ports.ts';
import { diagnoseFailure } from './diagnose.ts';
import type { Engine, EngineState } from './engine.ts';
import type { ProxyAuthTracker } from './proxy-auth.ts';

/** Ignore cancellations, blocks by other extensions and similar errors. */
const BENIGN_ERRORS = new Set([
  'net::ERR_ABORTED',
  'net::ERR_BLOCKED_BY_CLIENT',
  'NS_BINDING_ABORTED',
]);

type Route = LogEntryView['route'];

interface LoggedRequest extends RequestEvent {
  /** Save the route at request time. For events before engine startup, use current routing when reading the log. */
  route?: Route;
  hint?: FailureHint;
}

function routeOf(state: EngineState, url: string): Route {
  const e = explainUrl(state.compiled.table, state.compiled.meta, url);
  return { kind: e.kind, rule: e.rule, target: e.target, via: e.via, pac: e.pac };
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
      entry.route = routeOf(state, event.url);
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

  /** Request count, failure count and latest failure since the tab last navigated. */
  stats(tabId: number): {
    requests: number;
    failures: number;
    lastFailure?: { url: string; error: string; hint?: FailureHint };
  } {
    const since = this.navigationStart.get(tabId) ?? 0;
    let requests = 0;
    let failures = 0;
    let last: LoggedRequest | undefined;
    for (const entry of this.entries) {
      if (entry.tabId !== tabId || entry.time < since) continue;
      requests++;
      if (this.isFailure(entry)) {
        failures++;
        // Prefer failures with a diagnostic hint.
        if (!last || entry.hint || !last.hint) last = entry;
      }
    }
    const result: ReturnType<RequestLog['stats']> = { requests, failures };
    if (last) {
      result.lastFailure = { url: last.url, error: last.error ?? '' };
      if (last.hint) result.lastFailure.hint = last.hint;
    }
    return result;
  }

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
      if (filter.tabId !== undefined && entry.tabId !== filter.tabId) continue;
      if (filter.failuresOnly && !this.isFailure(entry)) continue;
      if (search && !entry.url.toLowerCase().includes(search)) continue;
      const { route, hint, ...event } = entry;
      const view: LogEntryView = {
        ...event,
        host: hostOf(entry.url),
        route: route ?? routeOf(state, entry.url),
      };
      if (hint) view.hint = hint;
      out.push(view);
    }
    return out;
  }

  clear(tabId?: number): void {
    this.entries = tabId === undefined ? [] : this.entries.filter((e) => e.tabId !== tabId);
    this.ports.broadcast({ kind: 'ph-event', type: 'log-changed' });
  }
}
