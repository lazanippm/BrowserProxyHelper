/**
 * Dispatch UI requests to services using the RPC contract in messaging/contract.ts.
 */
import {
  checkManualProxy,
  exportConfigYaml,
  explainUrl,
  hostOf,
  parseProxyLine,
  parseShareLinks,
  proxyUsability,
  registrableDomain,
} from '@proxyhelper/core';
import type { RpcHandlers } from '../messaging/server.ts';
import type { ProfileDetail, SiteView } from '../messaging/contract.ts';
import type { PlatformPorts } from '../platform/ports.ts';
import { DEFAULT_GEODATA_BASE, type ProfileMeta } from '../storage/schema.ts';
import type { Store } from '../storage/store.ts';
import type { BackupService } from './backup.ts';
import type { Engine } from './engine.ts';
import type { HealthService } from './health.ts';
import type { IdentityService } from './identity.ts';
import { editManualProxy } from './manual-proxy.ts';
import { proxyKey } from './diagnose.ts';
import { ProfileError, type ProfileService } from './profiles.ts';
import type { ProviderService } from './providers.ts';
import type { ProxyAuthTracker } from './proxy-auth.ts';
import type { RequestLog } from './request-log.ts';
import { setSiteRule } from './site.ts';
import { profileStats, routeView, statusView } from './views.ts';
import { msg } from '../i18n/messages.ts';

export interface Services {
  ports: PlatformPorts;
  store: Store;
  engine: Engine;
  profiles: ProfileService;
  providers: ProviderService;
  health: HealthService;
  requestLog: RequestLog;
  identity: IdentityService;
  backup: BackupService;
  authTracker: ProxyAuthTracker;
  startedAt: number;
}

export function createHandlers(s: Services): RpcHandlers {
  const status = async () => {
    const state = await s.engine.state();
    const view = statusView(
      state,
      await s.store.getHealth(state.profileKey),
      s.providers,
      s.ports.platform,
    );
    const exit = state.effective.proxies.get(view.exit ?? '');
    // Firefox receives the login with every connection.
    if (exit && (exit.kind === 'PROXY' || exit.kind === 'HTTPS') && !s.ports.auth.preemptive) {
      const key = proxyKey(String(exit.proxy.server), Number(exit.proxy.port));
      view.exitKeepsLogin = s.authTracker.keepsOtherLogin(key, state.credentials.get(key));
    }
    return view;
  };
  const rebuildStatus = async (reason: string) => {
    await s.engine.request(reason);
    return status();
  };
  /** The profile that the browser uses now. The settings name the next one before it is applied. */
  const activeId = () =>
    s.engine.state().then(
      (state) => state.profile?.id ?? null,
      async () => (await s.store.getSettings()).activeProfileId,
    );
  const summary = async (id: string) => {
    const meta = await s.store.getProfile(id);
    if (!meta) throw new ProfileError(msg('profile.notFound'));
    return { ...meta, active: (await activeId()) === id };
  };
  /** Find a profile by ID. Null is the default profile, which has no metadata. */
  const profileOf = async (id: string | null): Promise<ProfileMeta | null> => {
    if (id === null) return null;
    const meta = await s.store.getProfile(id);
    if (!meta) throw new ProfileError(msg('profile.notFound'));
    return meta;
  };
  const detail = async (meta: ProfileMeta | null): Promise<ProfileDetail> => {
    const state = await s.engine.state();
    // The active state also has diagnostics from compilation and rule set downloads.
    const source =
      (meta?.id ?? null) === (state.profile?.id ?? null) ? state : await s.engine.inspect(meta);
    return {
      id: meta?.id ?? null,
      name: meta?.name ?? msg('profile.default'),
      kind: meta?.kind ?? 'default',
      text: meta ? ((await s.store.getSource(meta.id)) ?? '') : '',
      editable: meta?.kind === 'local',
      diagnostics: source.diagnostics,
      stats: profileStats(source),
    };
  };

  /**
   * New manual proxies come first in the primary group, so a group without a saved choice would switch
   * to them. Save the current choice first, unless it does not lead to a proxy yet.
   */
  const keepExit = async () => {
    const { profileKey, effective, compiled } = await s.engine.state();
    const group = effective.settings.primaryGroup;
    if (!group || effective.groups.get(group)?.type !== 'select') return;
    const now = compiled.meta.groups[group]?.now;
    const exit = compiled.meta.via[group]?.at(-1);
    if (!now || !exit || !effective.proxies.has(exit)) return;
    const saved = await s.store.getSelections(profileKey);
    if (saved[group] !== now) await s.store.setSelection(profileKey, group, now);
    // A preset keeps the selector on Auto. Preserve its child until measurements can decide.
    if (effective.groups.get(now)?.type === 'url-test') {
      const child = compiled.meta.groups[now]?.now;
      if (child && saved[now] !== child) await s.store.setSelection(profileKey, now, child);
    }
  };

  const site = async (): Promise<SiteView> => {
    const tab = await s.ports.tabs.activeTab();
    const url = tab?.url ?? null;
    const supported = !!url && /^https?:\/\//i.test(url);
    if (!url || !supported) {
      return {
        url,
        host: null,
        domain: null,
        supported: false,
        explanation: null,
        siteRule: null,
        temporary: false,
        incognito: !!tab?.incognito,
        requests: 0,
        failures: 0,
        blocked: 0,
        problems: [],
      };
    }
    const state = await s.engine.state();
    const host = hostOf(url);
    const domain = registrableDomain(host);
    const incognito = !!tab?.incognito;
    const rules = await s.store.getSiteRules();
    const ruleOf = (name: string) => {
      const rule = rules.find((r) => r.domain === name);
      return { siteRule: rule?.action ?? null, temporary: rule?.temporary ?? incognito };
    };
    const { page, ...stats } = await s.requestLog.stats(tab!.id);
    const explanation = routeView(state, url, incognito);
    // The page may have loaded before the current route.
    const otherExit = page?.route.pac === explanation.pac ? page.otherExit : undefined;
    return {
      url,
      host,
      domain,
      supported,
      explanation,
      ...(otherExit && { otherExit }),
      ...ruleOf(domain),
      incognito,
      ...stats,
      problems: stats.problems.map((problem) => ({ ...problem, ...ruleOf(problem.domain) })),
    };
  };

  return {
    ping: () => ({ version: s.ports.version, startedAt: s.startedAt }),

    getStatus: status,
    setEnabled: async ({ enabled }) => {
      await s.store.updateSettings({ enabled });
      return rebuildStatus('enabled');
    },
    setMode: async ({ mode }) => {
      await s.store.updateSettings({ mode });
      return rebuildStatus('mode');
    },
    setNodeOrder: async ({ order }) => {
      await s.store.updateSettings({ nodeOrder: order });
      return rebuildStatus('node-order');
    },
    selectProxy: async ({ group, proxy }) => {
      const state = await s.engine.state();
      const target = state.effective.groups.get(group);
      if (!target) throw new Error(msg('group.notFound', { group }));
      if (!target.members.includes(proxy))
        throw new Error(msg('group.notMember', { proxy, group }));
      const member = state.effective.proxies.get(proxy);
      if (member && !member.usable)
        throw new Error(msg('proxy.unusable', { proxy, reason: member.reason ?? '' }));
      await s.store.setSelection(state.profileKey, group, proxy);
      return rebuildStatus('select');
    },
    testGroup: async ({ group, proxy }) => {
      await s.health.testGroup(group, proxy);
      return status();
    },
    openExtensions: ({ self }) => s.ports.tabs.openExtensions(self),
    refreshProviders: async () => {
      const state = await s.engine.state();
      s.providers.refresh(
        state.profileKey,
        state.config,
        state.effective,
        true,
        state.settings.enabled && !state.applyError ? state.compiled : undefined,
      );
      return status();
    },
    retryDownloads: async () => {
      return rebuildStatus('providers');
    },

    listProfiles: async () => {
      const active = await activeId();
      return (await s.store.listProfiles()).map((p) => ({ ...p, active: active === p.id }));
    },
    getProfile: async ({ id }) => detail(await profileOf(id)),
    addRemoteProfile: async (input) => summary((await s.profiles.addRemote(input)).id),
    addLocalProfile: async (input) => {
      const { added, notConverted } = await s.profiles.addLocal(input);
      const [first, ...others] = added;
      return {
        ...(await summary(first.id)),
        others: others.map((meta) => meta.name),
        notConverted,
      };
    },
    refreshProfile: async ({ id }) => summary((await s.profiles.refresh(id)).id),
    renameProfile: async ({ id, name }) => summary((await s.profiles.rename(id, name)).id),
    deleteProfile: async ({ id }) => {
      await s.profiles.remove(id);
    },
    saveProfileText: async ({ id, text }) => detail(await s.profiles.saveText(id, text)),
    setActiveProfile: async ({ id }) => {
      await s.profiles.setActive(id);
      return rebuildStatus('profile');
    },

    getOverlay: () => s.store.getOverlay(),
    saveCustomRules: async ({ rules, base }) => {
      const next = await s.store.updateOverlay((overlay) => {
        if (base !== undefined && (overlay.rules ?? []).join('\n') !== base) {
          throw new Error(msg('rules.conflict'));
        }
        return { ...overlay, rules };
      });
      await s.engine.request('custom-rules');
      return next;
    },
    saveManualProxy: async ({ proxy, replaces, index }) => {
      // An explicit Undo restores the previous slot and its selection. Ordinary additions keep today's exit.
      if (replaces === undefined && index === undefined) await keepExit();
      const next =
        replaces !== undefined
          ? await editManualProxy(s.store, s.engine, replaces, proxy)
          : await s.store.updateOverlay((overlay) => {
              const current = overlay.proxies ?? [];
              const checked = checkManualProxy(proxy, current);
              if (!checked.ok) throw new Error(checked.reason);
              const at = Math.min(index ?? current.length, current.length);
              return {
                ...overlay,
                proxies: [...current.slice(0, at), checked.proxy, ...current.slice(at)],
              };
            });
      await s.engine.request('manual-proxy');
      return next;
    },
    removeManualProxy: async ({ name }) => {
      const next = await s.store.updateOverlay((overlay) => ({
        ...overlay,
        proxies: (overlay.proxies ?? []).filter((p) => p.name !== name),
      }));
      await s.engine.request('manual-proxy');
      return next;
    },
    importLinks: async ({ text, plainType = 'http' }) => {
      const parseLine = (line: string) => parseProxyLine(line, plainType);
      const parsed = parseShareLinks(text, parseLine);
      const added: string[] = [];
      if (parsed.value.length) await keepExit();
      await s.store.updateOverlay((overlay) => {
        const proxies = [...(overlay.proxies ?? [])];
        for (const proxy of parsed.value) {
          let name = proxy.name;
          for (let i = 2; proxies.some((p) => p.name === name); i++) name = `${proxy.name} ${i}`;
          proxies.push({ ...proxy, name });
          added.push(name);
        }
        return { ...overlay, proxies };
      });
      await s.engine.request('import-links');
      const rejected = text.split(/\r?\n/).filter((line) => {
        if (!line.trim() || line.trim().startsWith('#')) return false;
        return !parseLine(line)?.ok;
      });
      const unusable = parsed.value.filter((p) => !proxyUsability(p, s.ports.platform).usable);
      return { added, unusable: unusable.length, rejected, diagnostics: parsed.diagnostics };
    },

    getSite: site,
    getSiteRules: () => s.store.getSiteRules(),
    setSiteRule: async ({ domain, action, temporary }) => {
      await setSiteRule(s.store, s.engine, domain, action, temporary);
      return site();
    },
    explain: async ({ url }) => {
      const state = await s.engine.state();
      return explainUrl(state.compiled.table, state.compiled.meta, url);
    },

    getLog: (filter) => s.requestLog.list(filter),
    clearLog: ({ tabId }) => {
      s.requestLog.clear(tabId);
    },

    exportConfig: async ({ id, includeOverlay, redact }) => {
      const meta = await profileOf(id);
      const state = await s.engine.state();
      const name = meta?.name ?? msg('profile.default');
      const { config, usesPreset, effective } =
        id === (state.profile?.id ?? null) ? state : await s.engine.inspect(meta);
      const text = exportConfigYaml(config, {
        ...(includeOverlay
          ? {
              overlay: {
                ...(await s.store.getOverlay()),
                rules: effective.rules.filter((r) => r.origin === 'overlay').map((r) => r.raw),
              },
              primaryGroup: effective.settings.primaryGroup,
              manualNames: effective.manualNames,
              generated: usesPreset,
            }
          : {}),
        redact,
      });
      return { text, filename: `${name.replace(/[\\/:*?"<>|]/g, '_')}.yaml` };
    },

    createBackup: async () => ({
      text: await s.backup.create(),
      filename: `proxyhelper-backup-${new Date(s.ports.now()).toISOString().slice(0, 10)}.json`,
    }),
    inspectBackup: ({ text }) => s.backup.inspect(text),
    restoreBackup: ({ text }) => s.backup.restore(text),
    getRestore: () => s.backup.undoable(),
    undoRestore: () => s.backup.undo(),

    getIdentity: async ({ activeTab }) =>
      s.identity.view(activeTab ? (await s.ports.tabs.activeTab())?.id : undefined),
    reloadTabs: async ({ scope }) => ({ reloaded: await s.identity.reloadTabs(scope) }),
    refreshLookup: async () => {
      await s.identity.refreshLookup();
      return s.identity.view();
    },

    getSettings: () => s.store.getSettings(),
    updateSettings: async ({ patch }) => {
      const next = await s.store.updateSettings(
        patch.geodataBase !== undefined && !patch.geodataBase.trim()
          ? { ...patch, geodataBase: DEFAULT_GEODATA_BASE }
          : patch,
      );
      await s.engine.request('settings');
      return next;
    },
  };
}
