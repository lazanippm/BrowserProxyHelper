/**
 * Cache provider files per profile and refresh them in the background. Only a successful
 * replacement from the currently configured source can change the routing table.
 */
import {
  explainUrl,
  hasProxyContent,
  isPlainObject,
  parseRuleSetMrs,
  parseRuleSetText,
  parseSubscription,
  probeUrl,
  providerHeaders,
  type CompileResult,
  type EffectiveConfig,
  type MihomoConfig,
  type ProxyBase,
  type ProxyProviderSpec,
  type RuleProviderSpec,
  type RuleSetContent,
} from '@proxyhelper/core';
import { msg } from '../i18n/messages.ts';
import type { FetchOptions, PlatformPorts } from '../platform/ports.ts';
import { BLOB, type StoredProvider } from '../storage/schema.ts';
import type { Store } from '../storage/store.ts';

const MAX_SIZE = 32 * 1024 * 1024;
const CONCURRENCY = 3;
const TIMEOUT_MS = 60_000;
const FIRST_TIMEOUT_MS = 15_000;

interface DownloadJob {
  key: string;
  id: string;
  url: string;
  spec: RuleProviderSpec | ProxyProviderSpec;
  retry?: string;
}

function requireSuccess<T extends { status: number }>(response: T): T {
  const { status } = response;
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
  return response;
}

/**
 * PAC cannot see HTTPS paths. Never change a host's routing, downgrade a URL or
 * modify a signed query. A probe token can select one HTTP request (ADR-006).
 * Only a missing rule or the profile's final MATCH,DIRECT permits this retry.
 */
function retryToken(
  url: string,
  effective: EffectiveConfig,
  compiled?: CompileResult,
): string | undefined {
  const primary = effective.settings.primaryGroup;
  if (!compiled || !primary || compiled.table.mode !== 'rule' || /[?#]/.test(url)) return;
  if (!URL.canParse(url)) return;
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' || parsed.username || parsed.password) return;
  const route = explainUrl(compiled.table, compiled.meta, parsed.href);
  if (route.kind !== 'no-match') {
    // The compiled table omits unsupported rules. Indexing the original list can select a different rule.
    if (
      route.origin !== 'config' ||
      route.target !== 'DIRECT' ||
      !/^\s*(MATCH|FINAL)\s*,/i.test(route.rule ?? '')
    )
      return;
  }
  // A load-balanced or empty group has no single selected member to probe.
  let name: string | null = primary;
  for (let depth = 0; name && depth <= effective.groups.size; depth++) {
    if (effective.proxies.has(name)) return compiled.meta.probeTokens[name];
    name = compiled.meta.groups[name]?.now ?? null;
  }
}

async function headerId(header?: Record<string, string>): Promise<string | undefined> {
  if (!header) return undefined;
  const bytes = new TextEncoder().encode(JSON.stringify(header));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function matchesSource(
  stored: StoredProvider<unknown> | undefined,
  spec: RuleProviderSpec | ProxyProviderSpec,
): Promise<boolean> {
  return (
    stored !== undefined &&
    stored.url === spec.url &&
    stored.headerId === (await headerId(spec.header)) &&
    (!('behavior' in spec) ||
      (stored.format === spec.format &&
        (stored.content as RuleSetContent).behavior === spec.behavior))
  );
}

export class ProviderService {
  private readonly running = new Map<string, string>();
  private readonly errors = new Map<string, string>();
  /** The current profile's downloads. A URL can change while an old response is in flight. */
  private active = new Map<string, DownloadJob>();

  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly onUpdated: () => void,
    private readonly onProgress: () => void = () => undefined,
  ) {}

  get downloading(): string[] {
    return [...new Set(this.running.values())];
  }

  get failures(): Record<string, string> {
    const failures: Record<string, string> = {};
    for (const [id, message] of this.errors) {
      const job = this.active.get(id);
      if (job) failures[job.spec.name] = message;
    }
    return failures;
  }

  async loadRuleSets(
    profileKey: string,
    config: EffectiveConfig,
  ): Promise<Record<string, RuleSetContent>> {
    const out: Record<string, RuleSetContent> = {};
    for (const spec of config.ruleProviders.values()) {
      if (spec.type !== 'http' || !spec.url) continue;
      const stored = await this.store.blobs.get<StoredProvider<RuleSetContent>>(
        BLOB.ruleSet(`${profileKey}:${spec.name}`),
      );
      if (stored && (await matchesSource(stored, spec))) out[spec.name] = stored.content;
    }
    return out;
  }

  async loadProxySets(
    profileKey: string,
    config: MihomoConfig,
  ): Promise<Record<string, ProxyBase[]>> {
    const out: Record<string, ProxyBase[]> = {};
    const providers = isPlainObject(config['proxy-providers']) ? config['proxy-providers'] : {};
    for (const [name, provider] of Object.entries(providers)) {
      if (
        !isPlainObject(provider) ||
        !provider.url ||
        /^(?:inline|file)$/i.test(String(provider.type))
      )
        continue;
      const stored = await this.store.blobs.get<StoredProvider<ProxyBase[]>>(
        BLOB.proxySet(`${profileKey}:${name}`),
      );
      if (
        stored &&
        stored.url === provider.url &&
        stored.headerId === (await headerId(providerHeaders(provider.header)))
      )
        out[name] = stored.content;
    }
    return out;
  }

  /** Start downloading missing or expired rule sets and proxy lists without waiting. */
  refresh(
    profileKey: string,
    _config: MihomoConfig,
    effective: EffectiveConfig,
    force = false,
    compiled?: CompileResult,
  ): void {
    const active = new Map<string, DownloadJob>();
    const specs: Array<RuleProviderSpec | ProxyProviderSpec> = [
      ...effective.ruleProviders.values(),
      ...effective.proxyProviders.values(),
    ];
    for (const spec of specs) {
      if (spec.type !== 'http' || !spec.url) continue;
      const url = spec.url;
      const key = ('behavior' in spec ? BLOB.ruleSet : BLOB.proxySet)(`${profileKey}:${spec.name}`);
      const id = JSON.stringify([
        key,
        url,
        'behavior' in spec && [spec.behavior, spec.format],
        spec.header,
      ]);
      const retry =
        'behavior' in spec && !spec.header ? retryToken(url, effective, compiled) : undefined;
      active.set(id, { key, id, url, spec, retry });
    }
    this.active = active;
    for (const id of this.errors.keys()) if (!active.has(id)) this.errors.delete(id);
    void this.collectJobs(active, effective, force);
  }

  private async collectJobs(
    active: Map<string, DownloadJob>,
    effective: EffectiveConfig,
    force: boolean,
  ): Promise<void> {
    const now = this.ports.now();
    const settings = await this.store.getSettings();
    const userAgent = effective.settings.globalUa ?? settings.subscriptionUserAgent;
    const jobs: DownloadJob[] = [];
    for (const job of active.values()) {
      const stored = await this.store.blobs.get<StoredProvider<unknown>>(job.key);
      if (
        !force &&
        stored &&
        (await matchesSource(stored, job.spec)) &&
        now - stored.fetchedAt < job.spec.interval * 1000
      )
        continue;
      jobs.push(job);
    }
    const queue = jobs.filter((job) => this.active.has(job.id) && !this.running.has(job.id));
    if (!queue.length) return;
    let changed = false;
    const worker = async () => {
      for (let queued = queue.shift(); queued; queued = queue.shift()) {
        const { id } = queued;
        try {
          const job = this.active.get(id);
          if (!job) continue;
          const content = await this.download(job, userAgent);
          const headers = await headerId(job.spec.header);
          if (!this.active.has(id)) continue;
          await this.store.blobs.set(job.key, {
            fetchedAt: this.ports.now(),
            url: job.url,
            ...(headers ? { headerId: headers } : {}),
            ...('behavior' in job.spec ? { format: job.spec.format } : {}),
            content,
          });
          this.errors.delete(id);
          changed = true;
        } catch (error) {
          if (this.active.has(id))
            this.errors.set(id, error instanceof Error ? error.message : String(error));
        } finally {
          this.running.delete(id);
        }
      }
    };
    queue.forEach((job) => this.running.set(job.id, job.spec.name));
    this.onProgress();
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    if (changed) this.onUpdated();
    else this.onProgress();
  }

  private async download(
    job: DownloadJob,
    userAgent: string,
  ): Promise<RuleSetContent | ProxyBase[]> {
    const { url, spec } = job;
    const options: FetchOptions = {
      userAgent,
      ...(spec.header ? { headers: spec.header } : {}),
      timeoutMs: job.retry ? FIRST_TIMEOUT_MS : TIMEOUT_MS,
      maxSize: MAX_SIZE,
    };
    // Retry a transport failure once. HTTP errors and invalid files already reached the server.
    const fetch = async <T>(
      read: (address: string, options: FetchOptions) => Promise<T>,
    ): Promise<T> => {
      try {
        return await read(url, options);
      } catch (error) {
        const token = this.active.get(job.id)?.retry;
        if (
          !token ||
          !(error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))
        )
          throw error;
        return read(probeUrl(url, token, this.ports.now()), { ...options, timeoutMs: TIMEOUT_MS });
      }
    };
    const { http } = this.ports;
    if ('behavior' in spec) {
      const parsed =
        spec.format === 'mrs'
          ? parseRuleSetMrs(
              requireSuccess(await fetch((address, opts) => http.fetchBytes(address, opts))).bytes,
              spec.behavior,
            )
          : parseRuleSetText(
              requireSuccess(await fetch((address, opts) => http.fetchText(address, opts))).text,
              spec.behavior,
              spec.format,
            );
      const error = parsed.diagnostics.find((d) => d.level === 'error');
      if (error) throw new Error(error.message);
      return parsed.value;
    }
    const parsed = parseSubscription(requireSuccess(await http.fetchText(url, options)).text);
    const proxies = parsed.value.config?.proxies ?? parsed.value.proxies;
    if (!hasProxyContent(proxies)) {
      const error = parsed.diagnostics.find((d) => d.level === 'error');
      throw new Error(error?.message ?? msg('provider.noProxies'));
    }
    return proxies;
  }
}
