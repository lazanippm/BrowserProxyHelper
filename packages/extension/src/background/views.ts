/**
 * Convert EngineState to the UI views defined in messaging/contract.ts without side effects.
 */
import {
  AUTO_GROUP,
  explainUrl,
  isBuiltinOutbound,
  recognizeRegion,
  type EffectiveConfig,
  type HealthRecord,
  type Platform,
} from '@proxyhelper/core';
import type {
  GroupView,
  MemberView,
  ProfileDetail,
  RouteView,
  StatusView,
} from '../messaging/contract.ts';
import type { EngineState } from './engine.ts';
import type { ProviderService } from './providers.ts';
import { msg } from '../i18n/messages.ts';

const regionCache = new Map<string, string | null>();

/**
 * Infer the two-letter ISO 3166-1 region code from the node name for the flag in the UI.
 * Cache results because names rarely change and each status update visits every member.
 */
export function regionOf(name: string): string | undefined {
  let region = regionCache.get(name);
  if (region === undefined) {
    region = recognizeRegion(name)?.country ?? null;
    if (regionCache.size >= 5000) regionCache.clear();
    regionCache.set(name, region);
  }
  return region ?? undefined;
}

function memberView(
  effective: EffectiveConfig,
  name: string,
  health: Record<string, HealthRecord>,
): MemberView {
  const proxy = effective.proxies.get(name);
  if (proxy) {
    const view: MemberView = {
      name,
      kind: 'proxy',
      type: proxy.proxy.type,
      usable: proxy.usable,
      origin: proxy.origin,
    };
    if (proxy.manualName !== undefined) view.manualName = proxy.manualName;
    if (proxy.reason) view.reason = proxy.reason;
    const region = regionOf(name);
    if (region) view.region = region;
    const record = health[name];
    if (record) {
      view.delay = record.delay;
      view.alive = record.alive;
      view.testedAt = record.testedAt;
      if (record.failure !== undefined) view.failure = record.failure;
    }
    return view;
  }
  if (effective.groups.has(name)) return { name, kind: 'group', usable: true };
  return { name, kind: 'builtin', usable: isBuiltinOutbound(name) };
}

export function groupViews(
  state: Pick<EngineState, 'effective' | 'compiled' | 'usesPreset'>,
  health: Record<string, HealthRecord>,
): GroupView[] {
  const { effective, compiled } = state;
  // Translate only generated groups. User profiles may have a group with the same name.
  const autoLabel = state.usesPreset ? msg('group.auto') : undefined;
  return [...effective.groups.values()].map((group) => {
    const status = compiled.meta.groups[group.name];
    const view: GroupView = {
      name: group.name,
      type: group.type,
      now: status?.now ?? null,
      hidden: group.hidden,
      selectable: group.type === 'select',
      members: group.members.map((name) => {
        const member = memberView(effective, name, health);
        if (autoLabel && member.kind === 'group' && name === AUTO_GROUP) member.label = autoLabel;
        return member;
      }),
    };
    if (autoLabel && group.name === AUTO_GROUP) view.label = autoLabel;
    if (status?.empty) view.empty = status.empty;
    return view;
  });
}

/** Trace a URL to its exit. Private windows can be set to ignore the routing table. */
export function routeView(state: EngineState, url: string, incognito = false): RouteView {
  const route = explainUrl(state.compiled.table, state.compiled.meta, url);
  if (!incognito || state.privateWindows !== 'direct') return route;
  return {
    ...route,
    kind: 'private',
    ruleIndex: null,
    rule: null,
    origin: null,
    target: null,
    via: ['DIRECT'],
    pac: 'DIRECT',
  };
}

/**
 * List exit names for identity and WebRTC only when this extension controls the proxy and the mode is not direct.
 */
export function exitVia(
  state: Pick<EngineState, 'settings' | 'control' | 'compiled' | 'effective'>,
): string[] {
  if (!state.settings.enabled || state.settings.mode === 'direct') return [];
  if (state.control !== 'controlled_by_this_extension') return [];
  if (state.settings.mode === 'global') return state.compiled.meta.globalVia;
  const primary = state.effective.settings.primaryGroup;
  return primary ? (state.compiled.meta.via[primary] ?? []) : [];
}

export function statusView(
  state: EngineState,
  health: Record<string, HealthRecord>,
  { downloading, failures }: Pick<ProviderService, 'downloading' | 'failures'>,
  platform: Platform,
): StatusView {
  const { settings, profile, effective, compiled, diagnostics } = state;
  const proxies = [...effective.proxies.values()];
  const via =
    settings.mode === 'global'
      ? compiled.meta.globalVia
      : effective.settings.primaryGroup
        ? (compiled.meta.via[effective.settings.primaryGroup] ?? [])
        : [];
  const exit = via.length ? via[via.length - 1]! : null;
  const view: StatusView = {
    enabled: settings.enabled,
    mode: settings.mode,
    preset: settings.preset,
    platform,
    control: state.control,
    siteAccess: state.siteAccess,
    privateWindows: state.privateWindows,
    profile: profile
      ? {
          id: profile.id,
          name: profile.name,
          kind: profile.kind,
          ...(profile.updatedAt ? { updatedAt: profile.updatedAt } : {}),
          ...(profile.lastError ? { lastError: profile.lastError } : {}),
          ...(profile.userinfo ? { userinfo: profile.userinfo } : {}),
        }
      : { id: null, name: msg('profile.default'), kind: 'default' },
    primaryGroup: effective.settings.primaryGroup,
    groups: groupViews(state, health),
    nodeOrder: settings.nodeOrder,
    counts: {
      errors: diagnostics.filter((d) => d.level === 'error').length,
      warnings: diagnostics.filter((d) => d.level === 'warn').length,
      proxies: proxies.length,
      usable: proxies.filter((p) => p.usable).length,
    },
    missingRuleSets: compiled.meta.missingRuleSets,
    downloading,
    lastApply: { at: state.appliedAt },
    exit,
  };
  const missingReason = compiled.meta.missingRuleSets.map((name) => failures[name]).find(Boolean);
  if (missingReason) view.missingReason = missingReason;
  if (state.applyError) view.lastApply.error = state.applyError;
  const exitRegion = exit ? regionOf(exit) : undefined;
  if (exitRegion) view.exitRegion = exitRegion;
  return view;
}

export function profileStats(state: Pick<EngineState, 'effective'>): ProfileDetail['stats'] {
  const { effective } = state;
  const byType: Record<string, number> = {};
  let usable = 0;
  for (const proxy of effective.proxies.values()) {
    byType[proxy.proxy.type] = (byType[proxy.proxy.type] ?? 0) + 1;
    if (proxy.usable) usable++;
  }
  return {
    proxies: effective.proxies.size,
    usable,
    groups: [...effective.groups.values()].filter((g) => !g.synthetic).length,
    rules: effective.rules.length,
    skippedRules: effective.rules.filter((r) => r.skip).length,
    byType,
  };
}
