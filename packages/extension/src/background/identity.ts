/**
 * IdentityService derives the identity from the exit, registers MAIN world scripts and sets Accept-Language (ARCHITECTURE §10).
 *
 * - Resolve from a binding, node name, exit IP lookup or fallback, in order (core/identity/resolve.ts).
 * - In auto mode, spoof only when this extension controls the proxy and traffic goes through it.
 * - Re-register only on change and record the time so older tabs can show a reload prompt.
 * - The global identity excludes listed sites and domains explicitly routed directly (ADR-011, identity-scope.ts).
 */
import {
  acceptLanguage,
  fnv1a,
  hostOf,
  INJECT_LANGUAGES,
  probeUrl,
  resolveIdentity,
  type Identity,
} from '@proxyhelper/core';
import { scriptFiles, type IdentityConfig } from '@proxyhelper/inject';
import type { IdentityView } from '../messaging/contract.ts';
import type { PlatformPorts } from '../platform/ports.ts';
import type { ExitLookupRecord, IdentityRecord } from '../storage/schema.ts';
import type { Store } from '../storage/store.ts';
import type { Engine, EngineState } from './engine.ts';
import { identityScope, seesIdentity, type IdentityScopePlan } from './identity-scope.ts';
import { exitVia } from './views.ts';
import { msg } from '../i18n/messages.ts';

/** Use HTTP so the PAC can read the probe token and route the lookup through the exit (ADR-006). */
export const LOOKUP_URL = 'http://ip-api.com/json/?fields=status,message,countryCode,timezone';
const LOOKUP_TTL = 24 * 3600_000;
const LOOKUP_RETRY = 10 * 60_000;

export interface IdentityPlan {
  identity: Identity;
  config: IdentityConfig;
  acceptLanguage: string | null;
  scope: IdentityScopePlan;
  problems: string[];
}

/** Return the canonical browser time zone name or null for an invalid zone. */
function canonicalZone(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function canonicalLocale(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? null;
  } catch {
    return null;
  }
}

export function lookupKey(state: EngineState, exit: string): string {
  const proxy = state.effective.proxies.get(exit);
  return proxy ? `${exit}|${String(proxy.proxy.server)}:${String(proxy.proxy.port)}` : exit;
}

/** Derive the identity plan from engine state without side effects. */
export function planIdentity(
  state: EngineState,
  options: { lookup: ExitLookupRecord | null; zones: ReadonlySet<string> },
): IdentityPlan {
  const settings = state.settings.identity;
  const xph = state.config['x-proxyhelper'];
  const via = exitVia(state);
  const exit = via.length ? via[via.length - 1]! : null;
  const off =
    settings.mode === 'off' || (settings.mode === 'auto' && xph?.identity?.default === 'off');
  const identity: Identity = off
    ? { source: 'none', exit, reason: 'off' }
    : resolveIdentity({
        mode: settings.mode === 'fixed' ? 'fixed' : 'auto',
        via,
        bindings: xph?.identity?.bindings ?? [],
        lookup: options.lookup?.error ? null : options.lookup,
        fallback: settings.mode === 'fixed' ? settings.fixed : settings.fallback,
      });

  const problems: string[] = [];
  const config: IdentityConfig = {};

  if (settings.spoofTimezone && identity.timezone) {
    const canonical = canonicalZone(identity.timezone);
    if (!canonical) problems.push(msg('identity.badZone', { zone: identity.timezone }));
    else if (options.zones.has(identity.timezone)) config.timezone = identity.timezone;
    else if (options.zones.has(canonical)) config.timezone = canonical;
    else problems.push(msg('identity.noZoneFile', { zone: identity.timezone }));
  }

  const locales: string[] = [];
  for (const tag of identity.locales ?? []) {
    const canonical = canonicalLocale(tag);
    if (!canonical) problems.push(msg('identity.badLocale', { tag }));
    else if (!locales.includes(canonical)) locales.push(canonical);
  }
  if (settings.spoofLanguage && locales.length) {
    const injectable = locales.filter((tag) => INJECT_LANGUAGES.includes(tag));
    for (const tag of locales) {
      if (!injectable.includes(tag)) problems.push(msg('identity.noLocaleFile', { tag }));
    }
    if (injectable.length) config.locales = injectable;
  }
  if (state.settings.webrtc.hideApi) config.hideWebRtc = true;

  return {
    identity,
    config,
    acceptLanguage: settings.acceptLanguage && locales.length ? acceptLanguage(locales) : null,
    scope: identityScope(state),
    problems,
  };
}

export class IdentityService {
  private queue: Promise<void> = Promise.resolve();
  private firstSync = true;
  private plan: IdentityPlan | null = null;
  private record: IdentityRecord | undefined;

  /** Last page load in each tab. `covered` tells whether the site was in the identity scope, if known. */
  private readonly loads = new Map<number, { time: number; host: string; covered?: boolean }>();
  private readonly lookupsInFlight = new Set<string>();

  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly engine: Engine,
    private readonly emit: () => void,
  ) {
    // Track the last main document load in each tab to determine whether it needs a reload.
    ports.requests.onRequest((event) => {
      if (event.type !== 'main_frame' || event.outcome !== 'completed') return;
      const host = hostOf(event.url);
      this.loads.set(event.tabId, {
        time: event.time,
        host,
        ...(this.plan ? { covered: seesIdentity(this.plan.scope, host) } : {}),
      });
    });
  }

  /** Serialize updates triggered by engine or settings changes. */
  sync(state: EngineState): Promise<void> {
    this.queue = this.queue
      .then(() => this.apply(state))
      .catch((error: unknown) => {
        console.error('[ProxyHelper] Failed to apply identity', error);
      });
    return this.queue;
  }

  private async apply(state: EngineState): Promise<void> {
    const zones = await this.ports.scripts.timeZones().catch(() => new Set<string>());
    const lookup = await this.lookupFor(state);
    const plan = planIdentity(state, { lookup, zones });
    this.plan = plan;
    this.record ??= await this.store.getIdentityRecord();

    const inject = Boolean(plan.config.timezone || plan.config.locales || plan.config.hideWebRtc);
    const files = inject ? scriptFiles(plan.config) : [];
    const { scope } = plan;
    const input = JSON.stringify([files, scope, plan.acceptLanguage, state.siteAccess]);
    const key = `${fnv1a(input)}:${input.length}`;
    // Extension updates clear registered scripts, so always apply them once at startup.
    if (!this.firstSync && this.record?.key === key) return;
    this.firstSync = false;

    let { config, acceptLanguage } = plan;
    let error: string | undefined;
    try {
      await this.ports.scripts.setIdentityScripts(inject ? { files, scope } : null);
      await this.ports.headers.setAcceptLanguage(acceptLanguage, scope);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      // Turn off both parts. Real page values next to a spoofed header would make the user stand out.
      config = {};
      acceptLanguage = null;
      await this.ports.scripts.setIdentityScripts(null).catch(() => undefined);
      await this.ports.headers.setAcceptLanguage(null, scope).catch(() => undefined);
    }

    // Sites that remain accessible keep the identity next to their proxy. Do not claim it for all the others.
    if (state.siteAccess !== 'all') {
      config = {};
      acceptLanguage = null;
    }

    const values = JSON.stringify([config, acceptLanguage]);
    const previous = this.record;
    const previousValues = previous
      ? JSON.stringify([
          {
            ...(previous.timezone ? { timezone: previous.timezone } : {}),
            ...(previous.locales ? { locales: previous.locales } : {}),
            ...(previous.hideWebRtc ? { hideWebRtc: true } : {}),
          },
          previous.acceptLanguage,
        ])
      : JSON.stringify([{}, null]);
    const record: IdentityRecord = {
      // Leave the key empty after a failure so the next update tries again.
      key: error === undefined ? key : '',
      acceptLanguage,
      hideWebRtc: config.hideWebRtc === true,
      changedAt: values === previousValues && previous ? previous.changedAt : this.ports.now(),
    };
    if (config.timezone) record.timezone = config.timezone;
    if (config.locales) record.locales = config.locales;
    if (error !== undefined) record.error = error;
    this.record = record;
    // Pages read the identity again after each event, so repeating an unchanged failure would never end.
    if (JSON.stringify(record) === JSON.stringify(previous)) return;
    await this.store.setIdentityRecord(record);
    this.emit();
  }

  // Optional exit IP lookup

  private async lookupFor(state: EngineState): Promise<ExitLookupRecord | null> {
    const settings = state.settings.identity;
    if (!settings.exitLookup || settings.mode !== 'auto') return null;
    const via = exitVia(state);
    const exit = via[via.length - 1];
    const token = exit ? state.compiled.meta.probeTokens[exit] : undefined;
    if (!exit || !token) return null;
    const key = lookupKey(state, exit);
    const cached = (await this.store.getLookups())[key];
    const now = this.ports.now();
    const fresh = cached && now - cached.at < (cached.error ? LOOKUP_RETRY : LOOKUP_TTL);
    // A lookup that bypasses the exit would return the user's own location.
    if (!fresh && !state.applyError && !this.lookupsInFlight.has(key))
      void this.runLookup(key, token);
    return cached ?? null;
  }

  private async runLookup(key: string, token: string): Promise<void> {
    this.lookupsInFlight.add(key);
    let record: ExitLookupRecord;
    try {
      const response = await this.ports.http.fetchText(
        probeUrl(LOOKUP_URL, token, this.ports.now()),
        {
          timeoutMs: 10_000,
          maxSize: 10_000,
        },
      );
      const body = JSON.parse(response.text) as {
        status?: string;
        message?: string;
        countryCode?: string;
        timezone?: string;
      };
      record =
        body.status === 'success'
          ? {
              at: this.ports.now(),
              ...(body.countryCode ? { country: body.countryCode } : {}),
              ...(body.timezone ? { timezone: body.timezone } : {}),
            }
          : { at: this.ports.now(), error: body.message ?? `HTTP ${response.status}` };
    } catch (error) {
      record = {
        at: this.ports.now(),
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      this.lookupsInFlight.delete(key);
    }
    await this.store.setLookup(key, record);
    await this.sync(await this.engine.state());
  }

  async refreshLookup(): Promise<void> {
    const state = await this.engine.state();
    const via = exitVia(state);
    const exit = via[via.length - 1];
    const token = exit ? state.compiled.meta.probeTokens[exit] : undefined;
    if (exit && token && !state.applyError) await this.runLookup(lookupKey(state, exit), token);
  }

  // UI

  async view(tabId?: number): Promise<IdentityView> {
    const state = await this.engine.state();
    await this.sync(state);
    const plan = this.plan!;
    const record = this.record;
    const settings = state.settings.identity;
    const via = exitVia(state);
    const exit = via[via.length - 1];
    const lookupRecord = exit ? (await this.store.getLookups())[lookupKey(state, exit)] : undefined;
    const load = tabId === undefined ? undefined : this.loads.get(tabId);
    const injected = Boolean(
      record?.timezone || record?.locales || record?.hideWebRtc || record?.acceptLanguage,
    );
    // A new rule or mode can move a site between the real values and the exit identity.
    const moved =
      injected &&
      load?.covered !== undefined &&
      load.covered !== seesIdentity(plan.scope, load.host);

    const problems = [...plan.problems];
    if (record?.error) problems.push(msg('identity.applyFailed', { error: record.error }));

    const lookup: IdentityView['lookup'] = {
      enabled: settings.exitLookup,
      status: !settings.exitLookup
        ? 'idle'
        : exit && this.lookupsInFlight.has(lookupKey(state, exit))
          ? 'pending'
          : lookupRecord?.error
            ? 'error'
            : lookupRecord
              ? 'ok'
              : 'idle',
    };
    if (lookupRecord?.country) lookup.country = lookupRecord.country;
    if (lookupRecord?.timezone) lookup.timezone = lookupRecord.timezone;
    if (lookupRecord?.at) lookup.at = lookupRecord.at;
    if (lookupRecord?.error) lookup.error = lookupRecord.error;

    const webrtc = await this.ports.privacy.getWebRtc().catch(() => null);
    return {
      mode: settings.mode,
      identity: plan.identity,
      applied:
        record && injected
          ? {
              ...(record.timezone ? { timezone: record.timezone } : {}),
              ...(record.locales ? { locales: record.locales } : {}),
              acceptLanguage: record.acceptLanguage,
              hideWebRtc: record.hideWebRtc,
              changedAt: record.changedAt,
            }
          : null,
      siteAccess: state.siteAccess,
      reloadNeeded: moved || Boolean(record && load && load.time < record.changedAt),
      problems,
      excluded: plan.scope.excluded.length + plan.scope.exactExcluded.length,
      omitted: plan.scope.omitted,
      lookup,
      webrtc: {
        supported: webrtc !== null,
        desired: webRtcPolicyFor(state),
        value: webrtc?.value ?? null,
        control: webrtc?.control ?? null,
      },
    };
  }

  /** Reload tabs to apply the new identity. */
  async reloadTabs(scope: 'active' | 'all'): Promise<number> {
    const tabs =
      scope === 'active'
        ? [await this.ports.tabs.activeTab()].filter((t) => t !== null)
        : await this.ports.tabs.list();
    let count = 0;
    for (const tab of tabs) {
      if (!/^https?:/i.test(tab.url)) continue;
      await this.ports.tabs.reload(tab.id).catch(() => undefined);
      count++;
    }
    return count;
  }
}

// WebRTC policy (WebRtcGuard, ARCHITECTURE section 10.6)

/** Return the desired webRTCIPHandlingPolicy or null to restore browser control. */
export function webRtcPolicyFor(state: EngineState): string | null {
  const xph = state.config['x-proxyhelper']?.webrtc;
  const when = xph?.when ?? state.settings.webrtc.when;
  const policy = xph?.policy ?? state.settings.webrtc.policy;
  if (when === 'never') return null;
  if (when === 'always') return policy;
  const via = exitVia(state);
  const exit = via[via.length - 1];
  const proxied =
    exit !== undefined && !['DIRECT', 'COMPATIBLE', 'REJECT', 'REJECT-DROP'].includes(exit);
  return proxied ? policy : null;
}

/**
 * Restrict WebRTC when proxied (disable_non_proxied_udp) and release control on direct or disabled connections.
 * If another extension owns the setting, notify the user and leave the setting alone.
 */
export class WebRtcGuard {
  private last: string | null | undefined;

  constructor(private readonly ports: PlatformPorts) {}

  async sync(state: EngineState): Promise<void> {
    const desired = webRtcPolicyFor(state);
    try {
      const current = await this.ports.privacy.getWebRtc();
      if (!current) return;
      if (
        current.control === 'controlled_by_other_extensions' ||
        current.control === 'not_controllable'
      )
        return;
      const ours = current.control === 'controlled_by_this_extension';
      if (desired === null) {
        if (ours) await this.ports.privacy.setWebRtc(null);
      } else if (!ours || current.value !== desired || this.last !== desired) {
        await this.ports.privacy.setWebRtc(desired);
      }
      this.last = desired;
    } catch (error) {
      console.error('[ProxyHelper] Failed to set WebRTC policy', error);
    }
  }
}
