/**
 * Track 407 challenges, credential rejections and warm-up status for each proxy (host:port).
 * This helps diagnose.ts distinguish invalid passwords from missing authentication challenges.
 *
 * Like the browser authentication cache, storage.session survives worker restarts and clears on browser restart.
 */
import { fnv1a } from '@proxyhelper/core';
import type { Credential, KeyValueArea } from '../platform/ports.ts';
import { proxyKey, type ProxyAuthRecord } from './diagnose.ts';

const KEY = 'proxy-auth';
const fingerprint = ({ username, password }: Credential) =>
  fnv1a(JSON.stringify([username, password]));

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

  /** Record a 407 and the credentials that the browser receives for it, if there are any. */
  challenged(host: string, port: number, credential: Credential | undefined): void {
    const now = this.now();
    this.update(host, port, (r) => {
      r.challenges++;
      r.lastChallengeAt = now;
      if (credential) r.login = fingerprint(credential);
      else {
        delete r.login;
        r.missing++;
        r.lastMissingAt = now;
      }
    });
  }

  /**
   * Whether the browser still signs in to this proxy with another login. Chromium keeps the login of an address
   * until the proxy refuses it or the browser closes, and it asks nobody in the meantime.
   */
  keepsOtherLogin(key: string, credential: Credential | undefined): boolean {
    const login = this.records[key]?.login;
    return login !== undefined && (!credential || login !== fingerprint(credential));
  }

  /** A second challenge for the same request means the proxy rejected the credentials. */
  rejected(host: string, port: number): void {
    const now = this.now();
    this.update(host, port, (r) => {
      r.rejected++;
      r.lastRejectedAt = now;
      delete r.login;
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
