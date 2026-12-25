/**
 * Dispatch UI requests to services using the RPC contract in messaging/contract.ts.
 */
import {
  buildPresetConfig,
  exportConfigYaml,
  explainUrl,
  hostOf,
  parseShareLinks,
  parseSubscription,
  registrableDomain,
  type Overlay,
} from '@proxyhelper/core';
import type { RpcHandlers } from '../messaging/server.ts';
import type { SiteView } from '../messaging/contract.ts';
import type { PlatformPorts } from '../platform/ports.ts';
import type { Store } from '../storage/store.ts';
import type { Engine } from './engine.ts';
import type { HealthService } from './health.ts';
import type { IdentityService } from './identity.ts';
import { ProfileError, type ProfileService } from './profiles.ts';
import type { ProviderService } from './providers.ts';
import type { RequestLog } from './request-log.ts';
import { setSiteRule } from './site.ts';
import { profileStats, statusView } from './views.ts';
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
  startedAt: number;
}

export function createHandlers(s: Services): RpcHandlers {
  const status = async () => {
    const state = await s.engine.state();
    return statusView(
      state,
      await s.store.getHealth(state.profileKey),
      s.providers.downloading,
      s.ports.platform,
    );
  };
  const rebuildStatus = async (reason: string) => {
    await s.engine.request(reason);
    return status();
  };
  const summary = async (id: string) => {
    const settings = await s.store.getSettings();
    const meta = await s.store.getProfile(id);
    if (!meta) throw new ProfileError(msg('profile.notFound'));
    return { ...meta, active: settings.activeProfileId === id };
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
        requests: 0,
        failures: 0,
      };
    }
    const state = await s.engine.state();
    const host = hostOf(url);
    const domain = registrableDomain(host);
    const overlay = await s.store.getOverlay();
    const rule = (overlay.siteRules ?? []).find((r) => r.domain === domain);
    return {
      url,
      host,
      domain,
      supported,
      explanation: explainUrl(state.compiled.table, state.compiled.meta, url),
      siteRule: rule?.action ?? null,

      ...s.requestLog.stats(tab!.id),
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
    testGroup: async ({ group }) => {
      await s.health.testGroup(group);
      return status();
    },
    refreshProviders: async () => {
      const state = await s.engine.state();
      s.providers.refresh(state.profileKey, state.config, state.effective, true);
      return status();
    },

    listProfiles: async () => {
      const settings = await s.store.getSettings();
      return (await s.store.listProfiles()).map((p) => ({
        ...p,
        active: settings.activeProfileId === p.id,
      }));
    },
    getProfile: async ({ id }) => {
      const state = await s.engine.state();
      if (id === null || id === state.profile?.id) {
        const meta = state.profile;
        return {
          id: meta?.id ?? null,
          name: meta?.name ?? msg('profile.default'),
          kind: meta?.kind ?? 'default',
          text: meta ? ((await s.store.getSource(meta.id)) ?? '') : '',
          editable: meta?.kind === 'local',
          diagnostics: state.diagnostics,
          stats: profileStats(state),
        };
      }
      const meta = await s.store.getProfile(id);
      if (!meta) throw new ProfileError(msg('profile.notFound'));
      return {
        id: meta.id,
        name: meta.name,
        kind: meta.kind,
        text: (await s.store.getSource(meta.id)) ?? '',
        editable: meta.kind === 'local',
        diagnostics: [],
        stats: { proxies: 0, usable: 0, groups: 0, rules: 0, skippedRules: 0, byType: {} },
      };
    },
    addRemoteProfile: async (input) => summary((await s.profiles.addRemote(input)).id),
    addLocalProfile: async (input) => summary((await s.profiles.addLocal(input)).id),
    refreshProfile: async ({ id }) => summary((await s.profiles.refresh(id)).id),
    renameProfile: async ({ id, name }) => summary((await s.profiles.rename(id, name)).id),
    deleteProfile: async ({ id }) => {
      await s.profiles.remove(id);
    },
    saveProfileText: async ({ id, text }) => {
      await s.profiles.saveText(id, text);
      const state = await s.engine.request('profile-text');
      const meta = await s.store.getProfile(id);
      return {
        id,
        name: meta?.name ?? '',
        kind: meta?.kind ?? 'local',
        text,
        editable: true,
        diagnostics: state.profile?.id === id ? state.diagnostics : [],
        stats: profileStats(state),
      };
    },
    setActiveProfile: async ({ id }) => {
      await s.profiles.setActive(id);
      return rebuildStatus('profile');
    },

    getOverlay: () => s.store.getOverlay(),
    saveOverlay: async ({ overlay }) => {
      const next = await s.store.updateOverlay((): Overlay => overlay);
      await s.engine.request('overlay');
      return next;
    },
    importLinks: async ({ text }) => {
      const parsed = parseShareLinks(text);
      const added: string[] = [];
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
      return { added, diagnostics: parsed.diagnostics };
    },

    getSite: site,
    setSiteRule: async ({ domain, action }) => {
      await setSiteRule(s.store, s.engine, domain, action);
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
      const state = await s.engine.state();
      const overlay = includeOverlay ? await s.store.getOverlay() : undefined;
      let config = state.config;
      let name = state.profile?.name ?? msg('profile.default');
      if (id !== null && id !== state.profile?.id) {
        const meta = await s.store.getProfile(id);
        if (!meta) throw new ProfileError(msg('profile.notFound'));
        name = meta.name;
        const text = (await s.store.getSource(id)) ?? '';
        const parsed = parseSubscription(text).value;
        config = parsed.config ?? buildPresetConfig(parsed.proxies, state.settings.preset);
      }
      const text = exportConfigYaml(config, {
        ...(overlay ? { overlay, primaryGroup: state.effective.settings.primaryGroup } : {}),
        redact,
      });
      return { text, filename: `${name.replace(/[\\/:*?"<>|]/g, '_')}.yaml` };
    },

    getIdentity: async ({ activeTab }) =>
      s.identity.view(activeTab ? (await s.ports.tabs.activeTab())?.id : undefined),
    reloadTabs: async ({ scope }) => ({ reloaded: await s.identity.reloadTabs(scope) }),
    refreshLookup: async () => {
      await s.identity.refreshLookup();
      return s.identity.view();
    },

    getSettings: () => s.store.getSettings(),
    updateSettings: async ({ patch }) => {
      const next = await s.store.updateSettings(patch);
      await s.engine.request('settings');
      return next;
    },
  };
}
