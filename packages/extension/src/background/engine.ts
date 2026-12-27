/**
 * ApplyService (ARCHITECTURE §7) combines settings, the active profile, overrides, rule sets
 * and runtime state, resolves and compiles the result, then sends the PAC to ProxyDriver.
 * Batch nearby requests. Callers rate-limit updates triggered by latency tests (ADR-018).
 */
import {
  buildPresetConfig,
  compileRouting,
  fnv1a,
  generatePac,
  parseSubscription,
  resolveConfig,
  type CompileResult,
  type Diagnostic,
  type EffectiveConfig,
  type MihomoConfig,
} from '@proxyhelper/core';
import type { PrivateWindows, SiteAccess } from '../messaging/contract.ts';
import type { Credential, PlatformPorts, ProxyControl } from '../platform/ports.ts';
import type { Overlay, ProfileMeta, Settings } from '../storage/schema.ts';
import { Store } from '../storage/store.ts';
import { chooseLogins, proxiesInUse, restrictProbes } from './logins.ts';
import type { ProviderService } from './providers.ts';
import { msg, setMessageLanguage } from '../i18n/messages.ts';

export interface EngineState {
  settings: Settings;
  profileKey: string;
  profile: ProfileMeta | null;
  config: MihomoConfig;
  usesPreset: boolean;
  effective: EffectiveConfig;
  compiled: CompileResult;
  diagnostics: Diagnostic[];
  pac: string;
  hash: string;
  control: ProxyControl;
  siteAccess: SiteAccess;
  privateWindows: PrivateWindows;
  appliedAt: number | null;
  /** Why traffic does not follow the routing table. */
  applyError?: string;
  /** Credentials by host:port for HTTP and HTTPS, plus SOCKS5 on Firefox. */
  credentials: Map<string, Credential>;
}

type Prepared = Pick<EngineState, 'config' | 'usesPreset' | 'effective' | 'compiled'>;

/** Processing the profile threw an error, and would again on every build. */
class ProfileFailure extends Error {}

function processing<T>(task: () => T): T {
  try {
    return task();
  } catch (error) {
    throw new ProfileFailure(error instanceof Error ? error.message : String(error));
  }
}

export class Engine {
  private current: EngineState | null = null;
  private building = false;
  private dirty = false;
  private reasons: string[] = [];
  private waiters: Array<{ resolve: (s: EngineState) => void; reject: (e: unknown) => void }> = [];
  private readonly listeners = new Set<(state: EngineState) => void>();

  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly providers: ProviderService,
  ) {}

  /** Set while the browser cannot run the applied routing table. */
  private routingError: string | undefined;
  private idle: Promise<void> = Promise.resolve();
  private lastIncognito: 'same' | 'direct' | null = null;
  private privateAllowed = false;

  /** Wait for the current build or start one if no result is available yet. */
  async state(): Promise<EngineState> {
    if (this.building) await this.idle;
    return this.current ?? this.request('init');
  }

  onChange(listener: (state: EngineState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Report that the browser could not run the applied routing table. Keep the message until a table is applied
   * again. The browser stays silent until the next request, and a build in progress would otherwise lose it.
   */
  routingFailed(message: string): void {
    // One broken table fails on every request.
    if (this.routingError !== undefined) return;
    this.routingError = message;
    const state = this.current;
    if (this.building || !state?.settings.enabled || state.applyError) return;
    this.current = { ...state, applyError: message };
    this.listeners.forEach((listener) => listener(this.current!));
  }

  /** Queue a rebuild and apply it after any active build so it picks up the latest changes. */
  request(reason: string): Promise<EngineState> {
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.reasons.push(reason);
      this.dirty = true;
      this.kick();
    });
  }

  private kick(): void {
    if (this.building) return;
    this.building = true;
    let finished!: () => void;
    this.idle = new Promise((resolve) => (finished = resolve));
    void (async () => {
      while (this.dirty) {
        this.dirty = false;
        const waiters = this.waiters.splice(0);
        const reason = [...new Set(this.reasons.splice(0))].join(',');
        try {
          const state = await this.build(reason);
          this.current = state;
          waiters.forEach((w) => w.resolve(state));
          this.listeners.forEach((listener) => listener(state));
        } catch (error) {
          waiters.forEach((w) => w.reject(error));
        }
      }
      this.building = false;
      finished();
    })();
  }

  /** Read the original subscription (Clash or share links) or use the default profile. */
  private async loadConfig(
    settings: Settings,
    profile: ProfileMeta | null,
    diagnostics: Diagnostic[],
  ) {
    if (!profile) return { config: buildPresetConfig([], settings.preset), usesPreset: true };
    const text = await this.store.getSource(profile.id);
    if (text === undefined) {
      diagnostics.push({
        level: 'error',
        code: 'profile.no-content',
        message: profile.lastError
          ? msg('profile.emptyWithError', { error: profile.lastError })
          : msg('profile.empty'),
      });
      return { config: buildPresetConfig([], settings.preset), usesPreset: true };
    }
    const parsed = processing(() => parseSubscription(text));
    diagnostics.push(...parsed.diagnostics);
    return {
      config: parsed.value.config ?? buildPresetConfig(parsed.value.proxies, settings.preset),
      usesPreset: parsed.value.config === null,
    };
  }

  /** Resolve and compile the profile with the user's changes and the downloaded lists. */
  private async prepare(
    settings: Settings,
    profileKey: string,
    profile: ProfileMeta | null,
    diagnostics: Diagnostic[],
  ): Promise<Prepared> {
    const { config: source, usesPreset } = await this.loadConfig(settings, profile, diagnostics);
    const config = processing(() => this.withSettings(source, settings));
    const overlay = await this.store.getRoutingOverlay();
    const manualRuleTargets = await this.store.manualRuleTargets(profileKey, overlay);
    const providerProxies = await this.providers.loadProxySets(profileKey, config);
    const { value: effective, diagnostics: problems } = processing(() =>
      resolveConfig({
        config,
        overlay,
        manualRuleTargets,
        providerProxies,
        platform: this.ports.platform,
        generated: usesPreset,
      }),
    );
    diagnostics.push(...problems);
    await this.store.followManualNames(profileKey, namesOfManual(effective));
    const ruleSets = await this.providers.loadRuleSets(profileKey, effective);
    const state = {
      selected: await this.store.getSelections(profileKey),
      health: await this.store.getHealth(profileKey),
    };
    const compiled = processing(() =>
      compileRouting({ config: effective, mode: settings.mode, state, ruleSets }),
    );
    diagnostics.push(...compiled.diagnostics);
    return { config, usesPreset, effective, compiled };
  }

  /** Block all sites. Neither the previous routing nor a direct connection is what the user chose. */
  private blockAll({ mode }: Settings): Prepared {
    const config: MihomoConfig = { rules: ['MATCH,REJECT'] };
    const { value: effective } = resolveConfig({ config, platform: this.ports.platform });
    const compiled = compileRouting({
      config: effective,
      mode: mode === 'direct' ? 'direct' : 'rule',
      state: { selected: {}, health: {} },
      ruleSets: {},
    });
    return { config, usesPreset: false, effective, compiled };
  }

  /**
   * Read any profile without applying it, using null for the default profile.
   * The details page and export use this for profiles that are not active.
   */
  async inspect(
    profile: ProfileMeta | null,
    overlay?: Overlay,
  ): Promise<Pick<EngineState, 'config' | 'usesPreset' | 'effective' | 'diagnostics'>> {
    const diagnostics: Diagnostic[] = [];
    const settings = await this.store.getSettings();
    const { config, usesPreset } = await this.loadConfig(settings, profile, diagnostics);
    const profileKey = Store.profileKey(profile?.id ?? null);
    const overrides = overlay ?? (await this.store.getRoutingOverlay());
    const resolved = resolveConfig({
      config,
      overlay: overrides,
      manualRuleTargets: await this.store.manualRuleTargets(profileKey, overrides),
      providerProxies: await this.providers.loadProxySets(
        Store.profileKey(profile?.id ?? null),
        config,
      ),
      platform: this.ports.platform,
      generated: usesPreset,
    });
    diagnostics.push(...resolved.diagnostics);
    return { config, usesPreset, effective: resolved.value, diagnostics };
  }

  /** Merge extension settings into x-proxyhelper. Explicit profile values take precedence. */
  private withSettings(config: MihomoConfig, settings: Settings): MihomoConfig {
    const xph = { ...(config['x-proxyhelper'] ?? {}) };
    if (settings.localResolve) xph.dns = { ...(xph.dns ?? {}), 'local-resolve': true };
    if (settings.bypass.length) xph.bypass = [...(xph.bypass ?? []), ...settings.bypass];
    if (!xph.geodata?.['base-url']) xph.geodata = { 'base-url': settings.geodataBase };
    return { ...config, 'x-proxyhelper': xph };
  }

  private async build(reason: string): Promise<EngineState> {
    const settings = await this.store.getSettings();
    setMessageLanguage(settings.language);
    const profileKey = Store.profileKey(settings.activeProfileId);
    const profile = settings.activeProfileId
      ? ((await this.store.getProfile(settings.activeProfileId)) ?? null)
      : null;
    const diagnostics: Diagnostic[] = [];
    let applyError: string | undefined;
    const { config, usesPreset, effective, compiled } = await this.prepare(
      settings,
      profileKey,
      profile,
      diagnostics,
    ).catch((error: unknown) => {
      if (!(error instanceof ProfileFailure)) throw error;
      const message = msg('profile.failed', { error: error.message });
      diagnostics.push({ level: 'error', code: 'profile.failed', message });
      if (settings.enabled && settings.mode !== 'direct') applyError = message;
      return this.blockAll(settings);
    });
    const inUse = proxiesInUse(settings.mode, effective, compiled.meta);
    const { credentials, conflicts, unavailable } = chooseLogins(
      effective,
      inUse,
      this.ports.platform,
    );
    restrictProbes(compiled, unavailable);
    const pac = generatePac(compiled.table);
    const hash = `${fnv1a(pac)}:${pac.length}`;
    for (const { proxy, owner, withheld } of conflicts) {
      diagnostics.push({
        level: 'warn',
        code: 'proxy.shared-login',
        message: msg(withheld ? 'proxy.loginWithheld' : 'proxy.sharedLogin', { proxy, owner }),
      });
    }
    // Hand them over on every build. A new password leaves the PAC unchanged.
    this.ports.auth.setCredentials(credentials);

    let control = await this.ports.proxy.getControl();
    let appliedAt = this.current?.appliedAt ?? null;
    try {
      if (!settings.enabled) {
        // Always release. Firefox holds requests after each background start until it hears a decision.
        await this.ports.proxy.release();
        this.routingError = undefined;
      } else if (control === 'controlled_by_other_extensions' || control === 'not_controllable') {
        applyError =
          control === 'not_controllable'
            ? msg('proxy.notControllable')
            : msg('proxy.otherExtension');
      } else {
        const applied = await this.store.getApplied();
        if (applied?.hash !== hash || control !== 'controlled_by_this_extension') {
          this.routingError = undefined;
          await this.ports.proxy.apply(compiled.table, pac);
          appliedAt = this.ports.now();
          await this.store.setApplied({ hash, at: appliedAt, reason });
        }
      }
      control = await this.ports.proxy.getControl();
    } catch (error) {
      applyError = error instanceof Error ? error.message : String(error);
    }

    const siteAccess = (await this.ports.siteAccess.granted())
      ? 'all'
      : this.ports.proxy.needsSiteAccess
        ? 'unrouted'
        : 'limited';
    if (settings.enabled && siteAccess === 'unrouted') applyError ??= msg('proxy.siteAccess');

    // Apply changed incognito settings only. The browser restarts the extension when the permission changes.
    const incognito = settings.enabled ? settings.incognito : 'same';
    if (incognito !== this.lastIncognito) {
      this.lastIncognito = incognito;
      this.privateAllowed = await this.ports.proxy.setIncognito(incognito).catch(() => false);
    }

    // Fetch missing or stale rule sets and proxy providers in the background, then rebuild.
    this.providers.refresh(
      profileKey,
      config,
      effective,
      false,
      settings.enabled && !applyError && !this.routingError ? compiled : undefined,
    );

    const state: EngineState = {
      settings,
      profileKey,
      profile,
      config,
      usesPreset,
      effective,
      compiled,
      diagnostics,
      pac,
      hash,
      control,
      siteAccess,
      privateWindows: this.privateAllowed ? incognito : 'off',
      appliedAt,
      credentials,
    };
    if (settings.enabled) applyError ??= this.routingError;
    if (applyError) state.applyError = applyError;
    return state;
  }
}

/** Map each manual proxy to the name it has in this profile. */
export function namesOfManual({ proxies, manualNames }: EffectiveConfig): Record<string, string> {
  return Object.fromEntries(manualNames.map((name) => [proxies.get(name)!.manualName!, name]));
}
