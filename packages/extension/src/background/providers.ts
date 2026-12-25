/**
 * ProviderService reads cached rule sets and proxy lists from IndexedDB (ARCHITECTURE §7).
 * Fetch missing or expired entries in the background and notify the engine to recompile.
 */
import {
  inferFormat,
  isPlainObject,
  normalizeProxies,
  parseRuleSetText,
  parseSubscription,
  DiagnosticBag,
  type EffectiveConfig,
  type MihomoConfig,
  type ProxyBase,
  type RuleProviderSpec,
  type RuleSetContent,
} from '@proxyhelper/core';
import type { PlatformPorts } from '../platform/ports.ts';
import { BLOB, type StoredProvider } from '../storage/schema.ts';
import type { Store } from '../storage/store.ts';

const MAX_CHARS = 32 * 1024 * 1024;
const CONCURRENCY = 3;

interface DownloadJob {
  key: string;
  label: string;
  run: () => Promise<void>;
}

export class ProviderService {
  private readonly running = new Set<string>();
  private readonly errors = new Map<string, string>();

  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly onUpdated: () => void,
  ) {}

  /** Downloads in progress. */
  get downloading(): string[] {
    return [...this.running];
  }

  /** Latest failure reason by display name. */
  get failures(): Record<string, string> {
    return Object.fromEntries(this.errors);
  }

  private ruleSetKey(profileKey: string, spec: RuleProviderSpec): string {
    return spec.implicit ? spec.name : `${profileKey}:${spec.name}`;
  }

  async loadRuleSets(
    profileKey: string,
    config: EffectiveConfig,
  ): Promise<Record<string, RuleSetContent>> {
    const out: Record<string, RuleSetContent> = {};
    for (const spec of config.ruleProviders.values()) {
      if (spec.type === 'inline') continue;
      const stored = await this.store.blobs.get<StoredProvider<RuleSetContent>>(
        BLOB.ruleSet(this.ruleSetKey(profileKey, spec)),
      );
      if (stored) out[spec.name] = stored.content;
    }
    return out;
  }

  async loadProxySets(
    profileKey: string,
    config: MihomoConfig,
  ): Promise<Record<string, ProxyBase[]>> {
    const out: Record<string, ProxyBase[]> = {};
    const providers = isPlainObject(config['proxy-providers']) ? config['proxy-providers'] : {};
    for (const name of Object.keys(providers)) {
      const stored = await this.store.blobs.get<StoredProvider<ProxyBase[]>>(
        BLOB.proxySet(`${profileKey}:${name}`),
      );
      if (stored) out[name] = stored.content;
    }
    return out;
  }

  /** Start downloading missing or expired rule sets and proxy lists without waiting. */
  refresh(
    profileKey: string,
    config: MihomoConfig,
    effective: EffectiveConfig,
    force = false,
  ): void {
    void this.collectJobs(profileKey, config, effective, force).then((jobs) => this.runJobs(jobs));
  }

  private async collectJobs(
    profileKey: string,
    config: MihomoConfig,
    effective: EffectiveConfig,
    force: boolean,
  ): Promise<DownloadJob[]> {
    const now = this.ports.now();
    const settings = await this.store.getSettings();
    const userAgent = effective.settings.globalUa ?? settings.subscriptionUserAgent;
    const jobs: DownloadJob[] = [];

    for (const spec of effective.ruleProviders.values()) {
      if (spec.type !== 'http' || !spec.url || spec.format === 'mrs') continue;
      const key = BLOB.ruleSet(this.ruleSetKey(profileKey, spec));
      const stored = await this.store.blobs.get<StoredProvider<RuleSetContent>>(key);
      if (!force && stored && now - stored.fetchedAt < spec.interval * 1000) continue;
      const url = spec.url;
      jobs.push({
        key,
        label: spec.name,
        run: async () => {
          const response = await this.ports.http.fetchText(url, {
            userAgent,
            ...(spec.header ? { headers: spec.header } : {}),
            timeoutMs: 60_000,
            maxChars: MAX_CHARS,
          });
          if (response.status < 200 || response.status >= 300)
            throw new Error(`HTTP ${response.status}`);
          const parsed = parseRuleSetText(
            response.text,
            spec.behavior,
            inferFormat(spec.format, url),
          );
          const error = parsed.diagnostics.find((d) => d.level === 'error');
          if (error) throw new Error(error.message);
          await this.store.blobs.set(key, { fetchedAt: this.ports.now(), content: parsed.value });
        },
      });
    }

    const providers = isPlainObject(config['proxy-providers']) ? config['proxy-providers'] : {};
    for (const [name, provider] of Object.entries(providers)) {
      const spec = effective.proxyProviders.get(name);
      if (!spec || spec.type !== 'http' || !spec.url || !isPlainObject(provider)) continue;
      const key = BLOB.proxySet(`${profileKey}:${name}`);
      const stored = await this.store.blobs.get<StoredProvider<ProxyBase[]>>(key);
      if (!force && stored && now - stored.fetchedAt < spec.interval * 1000) continue;
      const url = spec.url;
      jobs.push({
        key,
        label: name,
        run: async () => {
          const response = await this.ports.http.fetchText(url, {
            userAgent,
            ...(spec.header ? { headers: spec.header } : {}),
            timeoutMs: 60_000,
            maxChars: MAX_CHARS,
          });
          if (response.status < 200 || response.status >= 300)
            throw new Error(`HTTP ${response.status}`);
          const parsed = parseSubscription(response.text);
          const error = parsed.diagnostics.find((d) => d.level === 'error');
          if (error) throw new Error(error.message);
          const bag = new DiagnosticBag();
          const proxies = parsed.value.config
            ? normalizeProxies(parsed.value.config.proxies ?? [], name, bag)
            : parsed.value.proxies;
          await this.store.blobs.set(key, { fetchedAt: this.ports.now(), content: proxies });
        },
      });
    }
    return jobs;
  }

  private async runJobs(jobs: DownloadJob[]): Promise<void> {
    const queue = jobs.filter((job) => !this.running.has(job.label));
    let changed = false;
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        this.running.add(job.label);
        try {
          await job.run();
          this.errors.delete(job.label);
          changed = true;
        } catch (error) {
          this.errors.set(job.label, error instanceof Error ? error.message : String(error));
        } finally {
          this.running.delete(job.label);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    if (changed) this.onUpdated();
  }
}
