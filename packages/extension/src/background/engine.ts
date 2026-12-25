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
import type { Credential, PlatformPorts, ProxyControl } from '../platform/ports.ts';
import type { ProfileMeta, Settings } from '../storage/schema.ts';
import { Store } from '../storage/store.ts';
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
  appliedAt: number | null;
  applyError?: string;
  /** Credentials by host:port for HTTP and HTTPS, plus SOCKS5 on Firefox. */
  credentials: Map<string, Credential>;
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

  private idle: Promise<void> = Promise.resolve();
  private lastIncognito: 'same' | 'direct' | null = null;

  /** Wait for the current build or start one if no result is available yet. */
  async state(): Promise<EngineState> {
    if (this.building) await this.idle;
    return this.current ?? this.request('init');
  }

  onChange(listener: (state: EngineState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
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
    const parsed = parseSubscription(text);
    diagnostics.push(...parsed.diagnostics);
    return {
      config: parsed.value.config ?? buildPresetConfig(parsed.value.proxies, settings.preset),
      usesPreset: parsed.value.config === null,
    };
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
    const source = await this.loadConfig(settings, profile, diagnostics);
    const config = this.withSettings(source.config, settings);
    const overlay = await this.store.getOverlay();
    const providerProxies = await this.providers.loadProxySets(profileKey, config);
    const resolved = resolveConfig({
      config,
      overlay,
      providerProxies,
      platform: this.ports.platform,
    });
    diagnostics.push(...resolved.diagnostics);
    const effective = resolved.value;
    const ruleSets = await this.providers.loadRuleSets(profileKey, effective);
    const compiled = compileRouting({
      config: effective,
      mode: settings.mode,
      state: {
        selected: await this.store.getSelections(profileKey),
        health: await this.store.getHealth(profileKey),
      },
      ruleSets,
    });
    diagnostics.push(...compiled.diagnostics);
    const pac = generatePac(compiled.table);
    const hash = `${fnv1a(pac)}:${pac.length}`;

    let control = await this.ports.proxy.getControl();
    let appliedAt = this.current?.appliedAt ?? null;
    let applyError: string | undefined;
    try {
      if (!settings.enabled) {
        if (control === 'controlled_by_this_extension') await this.ports.proxy.release();
      } else if (control === 'controlled_by_other_extensions' || control === 'not_controllable') {
        applyError =
          control === 'not_controllable'
            ? msg('proxy.notControllable')
            : msg('proxy.otherExtension');
      } else {
        const applied = await this.store.getApplied();
        if (applied?.hash !== hash || control !== 'controlled_by_this_extension') {
          await this.ports.proxy.apply(compiled.table, pac);
          appliedAt = this.ports.now();
          await this.store.setApplied({ hash, at: appliedAt, reason });
        }
      }
      control = await this.ports.proxy.getControl();
    } catch (error) {
      applyError = error instanceof Error ? error.message : String(error);
    }

    // Apply changed incognito settings only. Ignore missing permission in private windows.
    const incognito = settings.enabled ? settings.incognito : 'same';
    if (incognito !== this.lastIncognito) {
      this.lastIncognito = incognito;
      await this.ports.proxy.setIncognito(incognito).catch(() => false);
    }

    // Fetch missing or stale rule sets and proxy providers in the background, then rebuild.
    this.providers.refresh(profileKey, config, effective);

    const state: EngineState = {
      settings,
      profileKey,
      profile,
      config,
      usesPreset: source.usesPreset,
      effective,
      compiled,
      diagnostics,
      pac,
      hash,
      control,
      appliedAt,
      credentials: collectCredentials(effective, this.ports.platform),
    };
    if (applyError) state.applyError = applyError;
    return state;
  }
}

function collectCredentials(effective: EffectiveConfig, platform: string): Map<string, Credential> {
  const map = new Map<string, Credential>();
  for (const proxy of effective.proxies.values()) {
    if (!proxy.usable || !proxy.kind || proxy.kind === 'DIRECT') continue;
    if (proxy.kind === 'SOCKS5' && platform === 'chromium') continue;
    const { username, password, server, port } = proxy.proxy;
    if (!username && !password) continue;
    const host = String(server)
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    const credential = { username: String(username ?? ''), password: String(password ?? '') };
    map.set(`${host}:${Number(port)}`, credential);
    map.set(`[${host}]:${Number(port)}`, credential);
  }
  return map;
}
