/**
 * Track 407 challenges, credential rejections and warm-up status for each proxy (host:port).
 * This helps diagnose.ts distinguish invalid passwords from missing authentication challenges.
 *
 * Like the browser authentication cache, storage.session survives worker restarts and clears on browser restart.
 */
import type { KeyValueArea } from '../platform/ports.ts';
import { proxyKey, type ProxyAuthRecord } from './diagnose.ts';

const KEY = 'proxy-auth';

export class ProxyAuthTracker {
  private records: Record<string, ProxyAuthRecord> = {};
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly session: KeyValueArea,
    private readonly now: () => number,
  ) {
    void session
      .get<Record<string, ProxyAuthRecord>>(KEY)
      .then((stored) => {
        // Prefer new data recorded during startup.
        this.records = { ...stored, ...this.records };
      })
      .catch(() => undefined);
  }

  private update(host: string, port: number, change: (record: ProxyAuthRecord) => void): void {
    const key = proxyKey(host, port);
    const record = this.records[key] ?? { challenges: 0, missing: 0, rejected: 0, updatedAt: 0 };
    change(record);
    record.updatedAt = this.now();
    this.records[key] = record;
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      void this.session.set({ [KEY]: this.records }).catch(() => undefined);
    }, 500);
  }

  /** Record a 407. The provided flag indicates whether credentials were available. */
  challenged(host: string, port: number, provided: boolean): void {
    const now = this.now();
    this.update(host, port, (r) => {
      r.challenges++;
      r.lastChallengeAt = now;
      if (!provided) {
        r.missing++;
        r.lastMissingAt = now;
      }
    });
  }

  /** A second challenge for the same request means the proxy rejected the credentials. */
  rejected(host: string, port: number): void {
    const now = this.now();
    this.update(host, port, (r) => {
      r.rejected++;
      r.lastRejectedAt = now;
    });
  }

  /** Record the HTTP response to a warm-up request sent through this proxy. */
  warmedUp(host: string, port: number, status: number | undefined): void {
    if (status === undefined) return;
    this.update(host, port, (r) => (r.warmUpStatus = status));
  }

  get(key: string): ProxyAuthRecord | undefined {
    return this.records[key];
  }
}
