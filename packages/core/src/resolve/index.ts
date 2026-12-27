/**
 * Combine the source config, overlays and downloaded proxies into an EffectiveConfig (ARCHITECTURE §§4.1 and 5.1).
 * Expand groups, filter capabilities, validate rules, register implicit GEOSITE/GEOIP lists and choose the primary group.
 * The compiler handles runtime selections and health data.
 */
import { coreMessage, localizedNote } from '../i18n/messages.ts';
import { PRESET_AUTO_NAME, uniqueProxyName } from './names.ts';
import { autoGroupMembers } from './presets.ts';
import { proxyUsability, RULE_TYPES, type OutboundKind } from '../capability/registry.ts';
import { DiagnosticBag, type Result } from '../diagnostics.ts';
import type {
  IdentityBinding,
  MihomoConfig,
  Mode,
  Platform,
  ProxyBase,
  ProxyGroup,
  ProxyProvider,
  RuleProvider,
} from '../model/types.ts';
import {
  isRuleComment,
  LOGIC_TYPES,
  parseRuleLine,
  replaceRuleTarget,
  type ParsedRule,
  type RuleCondition,
} from '../parse/rule.ts';
import {
  fromPayload,
  inferFormat,
  normalizeBehavior,
  type RuleSetBehavior,
} from '../parse/rule-set.ts';
import { isBuiltinOutbound, isPlainObject, normalizeProxies } from '../parse/yaml.ts';
import { isIpLiteral } from '../util/ip.ts';
import { compileNameFilter, goRegexToJs } from '../util/regex.ts';
import { asString } from '../util/text.ts';

export const DEFAULT_GEODATA_BASE = 'https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo';
export const DEFAULT_TEST_URL = 'http://www.gstatic.com/generate_204';
export const GLOBAL_GROUP = 'GLOBAL';

/** Site shortcuts from the popup take priority over all other rules. */
export interface SiteRule {
  domain: string;
  action: 'proxy' | 'direct' | 'reject';
}

/** Write a site rule as mihomo reads it. Its domain rules skip IP addresses. */
export function siteRuleLine({ domain, action }: SiteRule, primaryGroup: string | null): string {
  const target = { proxy: primaryGroup ?? GLOBAL_GROUP, direct: 'DIRECT', reject: 'REJECT' }[
    action
  ];
  if (!isIpLiteral(domain)) return `DOMAIN-SUFFIX,${domain},${target}`;
  const range = domain.includes(':') ? `IP-CIDR6,${domain}/128` : `IP-CIDR,${domain}/32`;
  return `${range},${target},no-resolve`;
}

/** Keep user edits in the overlay so subscription updates preserve them (ADR-003). */
export interface Overlay {
  rules?: string[];
  proxies?: ProxyBase[];
  siteRules?: SiteRule[];
}

export interface EffectiveProxy {
  name: string;
  /** Original overlay name before resolving profile and provider collisions. */
  manualName?: string;
  proxy: ProxyBase;
  origin: 'config' | 'provider' | 'manual';
  provider?: string;
  usable: boolean;
  reason?: string;
  kind?: OutboundKind;
}

export interface EffectiveGroup {
  name: string;
  type: string;
  supported: boolean;
  /** Unique proxy, group and built-in outbound names in configuration order. */
  members: string[];
  hidden: boolean;
  icon?: string;
  testUrl: string;
  /** Seconds between scheduled probes. Zero disables the schedule. */
  interval: number;
  timeout: number;
  tolerance: number;
  lazy: boolean;
  expectedStatus?: string | number;
  strategy?: string;
  defaultSelected?: string;
  /** Outbound for groups emptied by filtering (empty-fallback, default COMPATIBLE). */
  emptyFallback: string;
  synthetic?: boolean;
}

export interface RuleProviderSpec {
  name: string;
  type: 'http' | 'inline' | 'file';
  behavior: RuleSetBehavior;
  format: 'yaml' | 'text' | 'mrs';
  url?: string;
  /** Update interval in seconds. */
  interval: number;
  header?: Record<string, string>;
  payload?: unknown[];
  implicit?: 'geosite' | 'geoip';
}

export interface ProxyProviderSpec {
  name: string;
  type: 'http' | 'inline' | 'file';
  url?: string;
  interval: number;
  header?: Record<string, string>;
}

export interface ResolvedRule {
  index: number;
  raw: string;
  origin: 'site' | 'overlay' | 'config';
  rule: ParsedRule | null;
  /** Why this rule is inactive, such as an unsupported type or missing target. */
  skip?: string;
}

export interface ResolvedSettings {
  primaryGroup: string | null;
  emptyGroup: 'reject' | 'direct';
  localResolve: boolean;
  bypass: string[];
  geodataBase: string;
  identity: { default: 'auto' | 'off'; bindings: IdentityBinding[] };
  webrtc: { policy: string; when: 'proxied' | 'always' | 'never' };
  globalUa?: string;
}

export interface EffectiveConfig {
  mode: Mode;
  /** Resolved names in overlay order, independent of group membership. */
  manualNames: string[];
  proxies: Map<string, EffectiveProxy>;
  groups: Map<string, EffectiveGroup>;
  rules: ResolvedRule[];
  ruleProviders: Map<string, RuleProviderSpec>;
  proxyProviders: Map<string, ProxyProviderSpec>;
  settings: ResolvedSettings;
}

export interface ResolveInput {
  config: MihomoConfig;
  overlay?: Overlay;
  /** Bind an existing custom rule to its original manual node before resolving subscription collisions. */
  manualRuleTargets?: ReadonlyMap<string, string>;
  /** Downloaded and parsed proxies keyed by provider name. */
  providerProxies?: Record<string, ProxyBase[]>;
  platform: Platform;
  /** The config comes from buildPresetConfig, so its automatic group also tests manual proxies. */
  generated?: boolean;
}

/** Accept mihomo adapter names such as Shadowsocks and Http as well as config type names in exclude-type. */
const ADAPTER_TYPE: Record<string, string> = {
  ss: 'shadowsocks',
  ssr: 'shadowsocksr',
  wireguard: 'wireguard',
  socks5: 'socks5',
};

export function providerHeaders(value: unknown): Record<string, string> | undefined {
  if (!isPlainObject(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    out[key] = Array.isArray(raw) ? raw.map(String).join(', ') : String(raw);
  }
  return out;
}

function sourceType(value: unknown): 'http' | 'inline' | 'file' {
  const type = asString(value).toLowerCase();
  return type === 'inline' || type === 'file' ? type : 'http';
}

export function resolveConfig(input: ResolveInput): Result<EffectiveConfig> {
  const bag = new DiagnosticBag();
  const { config, overlay = {}, providerProxies = {}, platform } = input;
  const xph = isPlainObject(config['x-proxyhelper']) ? config['x-proxyhelper'] : {};

  // 1. Add proxies from the config, providers and manual entries in that order.
  const proxies = new Map<string, EffectiveProxy>();
  const configProxyNames: string[] = [];
  const providerProxyNames: string[] = [];
  const groupDefs = config['proxy-groups'] ?? [];
  const groupNames = new Set(groupDefs.map((g) => g.name));
  const addProxy = (
    proxy: ProxyBase,
    origin: EffectiveProxy['origin'],
    path: string,
    provider?: string,
  ): string | null => {
    let name = proxy.name;
    const taken = (candidate: string) =>
      proxies.has(candidate) || (origin === 'manual' && groupNames.has(candidate));
    if (taken(name) || isBuiltinOutbound(name)) {
      if (origin === 'config') {
        bag.warn('proxy.duplicate-name', coreMessage('Skipped duplicate proxy {0}', name), path);
        return null;
      }
      name = uniqueProxyName(name, taken, origin === 'manual' ? undefined : provider);
      bag.info('proxy.renamed', coreMessage('Renamed a duplicate proxy to {0}', name), path);
    }
    const usability = proxyUsability(proxy, platform);
    const entry: EffectiveProxy = {
      name,
      proxy: { ...proxy, name },
      origin,
      usable: usability.usable,
    };
    if (provider) entry.provider = provider;
    if (origin === 'manual') entry.manualName = proxy.name;
    if (usability.usable) entry.kind = usability.kind;
    else entry.reason = usability.reason;
    proxies.set(name, entry);
    return name;
  };

  (config.proxies ?? []).forEach((proxy, index) => {
    const name = addProxy(proxy, 'config', `proxies[${index}]`);
    if (name) configProxyNames.push(name);
  });

  const proxyProviders = new Map<string, ProxyProviderSpec>();
  const providerMembers = new Map<string, string[]>();
  const rawProviders = isPlainObject(config['proxy-providers']) ? config['proxy-providers'] : {};
  for (const [providerName, value] of Object.entries(rawProviders)) {
    const path = `proxy-providers.${providerName}`;
    if (!isPlainObject(value)) {
      bag.error('proxy-provider.invalid', coreMessage('A proxy provider must be a mapping'), path);
      continue;
    }
    const provider: ProxyProvider = value;
    const spec: ProxyProviderSpec = {
      name: providerName,
      type: sourceType(provider.type),
      interval: Number(provider.interval) > 0 ? Number(provider.interval) : 86400,
    };
    if (provider.url) spec.url = String(provider.url);
    const header = providerHeaders(provider.header);
    if (header) spec.header = header;
    if (spec.type === 'http' && !spec.url) {
      bag.error(
        'proxy-provider.no-url',
        coreMessage('The HTTP proxy provider is missing its URL'),
        path,
      );
    }
    proxyProviders.set(providerName, spec);

    const raw =
      spec.type === 'inline'
        ? normalizeProxies(provider.payload ?? [], `${path}.payload`, bag)
        : (providerProxies[providerName] ?? []);
    const members: string[] = [];
    for (const proxy of applyProviderRules(raw, provider, path, bag)) {
      const name = addProxy(proxy, 'provider', path, providerName);
      if (name) {
        members.push(name);
        providerProxyNames.push(name);
      }
    }
    providerMembers.set(providerName, members);
  }

  const manualNames: string[] = [];
  (overlay.proxies ?? []).forEach((proxy, index) => {
    const name = addProxy(proxy, 'manual', coreMessage('Manual proxy[{0}]', index));
    if (name) manualNames.push(name);
  });

  // 2. Expand proxy groups.
  const isKnownMember = (name: string) =>
    proxies.has(name) || groupNames.has(name) || (isBuiltinOutbound(name) && name !== 'GLOBAL');

  const groups = new Map<string, EffectiveGroup>();
  groupDefs.forEach((def, index) => {
    const path = `proxy-groups[${index}]`;
    groups.set(
      def.name,
      expandGroup(def, path, {
        bag,
        proxies,
        isKnownMember,
        configProxyNames,
        providerProxyNames,
        providerMembers,
      }),
    );
  });

  // 3. Choose the primary group.
  const primaryGroup = pickPrimaryGroup(config, xph['primary-group'], groups);
  if (primaryGroup && manualNames.length) {
    const group = groups.get(primaryGroup);
    if (group) {
      group.members = [...manualNames, ...group.members.filter((m) => !manualNames.includes(m))];
    }
  }
  const autoGroup = input.generated ? groups.get(PRESET_AUTO_NAME) : undefined;
  if (autoGroup) autoGroup.members = autoGroupMembers(autoGroup.members, manualNames);

  // By default, GLOBAL contains all groups and proxies as in mihomo.
  if (!groups.has(GLOBAL_GROUP)) {
    groups.set(GLOBAL_GROUP, {
      ...groupDefaults('select'),
      name: GLOBAL_GROUP,
      type: 'select',
      supported: true,
      members: [...groupDefs.map((g) => g.name), ...proxies.keys(), 'DIRECT'],
      hidden: true,
      synthetic: true,
    });
  }
  breakCycles(groups, bag);

  // 4. Resolve rules.
  const ruleProviders = new Map<string, RuleProviderSpec>();
  const rawRuleProviders = isPlainObject(config['rule-providers']) ? config['rule-providers'] : {};
  for (const [name, value] of Object.entries(rawRuleProviders)) {
    const spec = ruleProviderSpec(name, value, bag);
    if (spec) ruleProviders.set(name, spec);
  }
  const geodataBase = String(
    (isPlainObject(xph.geodata) && xph.geodata['base-url']) || DEFAULT_GEODATA_BASE,
  ).replace(/\/+$/, '');

  const aliases = new Map(manualNames.map((name) => [proxies.get(name)!.manualName!, name]));
  const bindManual = (line: string) => {
    const node = input.manualRuleTargets?.get(line);
    const target = node && aliases.get(node);
    if (!target) return line;
    const parsed = parseRuleLine(line);
    return parsed.ok && parsed.rule.target !== target
      ? replaceRuleTarget(line, parsed.rule, target)
      : line;
  };
  const lines: Array<{ raw: string; origin: ResolvedRule['origin'] }> = [
    ...(overlay.siteRules ?? []).map((site) => ({
      raw: siteRuleLine(site, primaryGroup),
      origin: 'site' as const,
    })),
    ...(overlay.rules ?? [])
      .filter((line) => !isRuleComment(line))
      .map((raw) => ({ raw: bindManual(raw), origin: 'overlay' as const })),
    ...(config.rules ?? []).map((raw) => ({ raw, origin: 'config' as const })),
  ];
  const isTarget = (name: string) =>
    proxies.has(name) || groups.has(name) || isBuiltinOutbound(name);

  const rules: ResolvedRule[] = lines.map(({ raw, origin }, index) => {
    const path =
      origin === 'config'
        ? `rules[${index - (lines.length - (config.rules?.length ?? 0))}]`
        : origin === 'site'
          ? coreMessage('Site rules')
          : coreMessage('Custom rules');
    const resolved: ResolvedRule = { index, raw, origin, rule: null };
    const parsed = parseRuleLine(raw);
    if (!parsed.ok) {
      resolved.skip = parsed.reason;
      bag.warn('rule.invalid', coreMessage('Invalid rule {1} ({0})', parsed.reason, raw), path);
      return resolved;
    }
    resolved.rule = parsed.rule;
    const unsupported = checkCondition(parsed.rule, ruleProviders);
    if (unsupported) {
      resolved.skip = unsupported;
      bag.info(
        'rule.skipped',
        coreMessage('Skipped rule {1} in the browser ({0})', unsupported, raw),
        path,
      );
      return resolved;
    }
    if (!isTarget(parsed.rule.target)) {
      resolved.skip = coreMessage('Target {0} does not exist', parsed.rule.target);
      bag.error(
        'rule.unknown-target',
        coreMessage('Unknown rule target {0}', parsed.rule.target),
        path,
      );
      return resolved;
    }
    if (parsed.rule.target === 'PASS') {
      resolved.skip = coreMessage('PASS skips this top-level rule');
      return resolved;
    }
    registerImplicitProviders(parsed.rule, ruleProviders, geodataBase);
    return resolved;
  });

  // 5. Apply settings.
  const identity = isPlainObject(xph.identity) ? xph.identity : {};
  const webrtc = isPlainObject(xph.webrtc) ? xph.webrtc : {};
  const bindings = (Array.isArray(identity.bindings) ? identity.bindings : []).filter(
    (b): b is IdentityBinding => {
      if (!isPlainObject(b) || (!b.name && !b.match)) return false;
      if (b.match && !goRegexToJs(asString(b.match)).ok) {
        bag.warn(
          'identity.bad-match',
          coreMessage('Invalid identity binding pattern {0}', asString(b.match)),
          'x-proxyhelper.identity',
        );
        return false;
      }
      return true;
    },
  );
  const when = webrtc.when === 'always' || webrtc.when === 'never' ? webrtc.when : 'proxied';
  const settings: ResolvedSettings = {
    primaryGroup,
    emptyGroup: xph['empty-group'] === 'direct' ? 'direct' : 'reject',
    localResolve: isPlainObject(xph.dns) && xph.dns['local-resolve'] === true,
    bypass: Array.isArray(xph.bypass) ? xph.bypass.map(String) : [],
    geodataBase,
    identity: { default: identity.default === 'off' ? 'off' : 'auto', bindings },
    webrtc: { policy: String(webrtc.policy ?? 'disable_non_proxied_udp'), when },
  };
  if (typeof config['global-ua'] === 'string') settings.globalUa = config['global-ua'];

  const mode: Mode = config.mode === 'global' || config.mode === 'direct' ? config.mode : 'rule';
  return {
    value: { mode, proxies, manualNames, groups, rules, ruleProviders, proxyProviders, settings },
    diagnostics: bag.items,
  };
}

// Proxy providers

function applyProviderRules(
  proxies: ProxyBase[],
  provider: ProxyProvider,
  path: string,
  bag: DiagnosticBag,
): ProxyBase[] {
  const filter = provider.filter ? compileNameFilter(String(provider.filter)) : null;
  const exclude = provider['exclude-filter']
    ? compileNameFilter(String(provider['exclude-filter']))
    : null;
  if (filter && !filter.ok)
    bag.warn('provider.bad-filter', coreMessage('Invalid filter — {0}', filter.reason), path);
  if (exclude && !exclude.ok)
    bag.warn(
      'provider.bad-filter',
      coreMessage('Invalid exclude-filter — {0}', exclude.reason),
      path,
    );
  const excludeTypes = splitTypes(provider['exclude-type']);
  const override = isPlainObject(provider.override) ? provider.override : {};
  const renames = (Array.isArray(override['proxy-name']) ? override['proxy-name'] : [])
    .map((rule) => {
      if (!isPlainObject(rule)) return null;
      const regex = goRegexToJs(String(rule.pattern ?? ''));
      return regex.ok
        ? {
            re: new RegExp(regex.regex.source, `${regex.regex.flags}g`),
            target: String(rule.target ?? ''),
          }
        : null;
    })
    .filter((r): r is { re: RegExp; target: string } => r !== null);
  const prefix = String(override['additional-prefix'] ?? '');
  const suffix = String(override['additional-suffix'] ?? '');

  return proxies
    .filter(
      (p) =>
        (!filter || !filter.ok || filter.test(p.name)) && !(exclude?.ok && exclude.test(p.name)),
    )
    .filter((p) => !matchesType(p.type, excludeTypes))
    .map((p) => {
      let name = p.name;
      for (const rename of renames) name = name.replace(rename.re, rename.target);
      return { ...p, name: `${prefix}${name}${suffix}` };
    });
}

function splitTypes(value: unknown): string[] {
  return asString(value)
    .split('|')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function matchesType(type: string, excluded: string[]): boolean {
  if (!excluded.length) return false;
  const t = String(type).toLowerCase();
  return excluded.includes(t) || excluded.includes(ADAPTER_TYPE[t] ?? t);
}

// Proxy groups

function groupDefaults(type: string) {
  const testing = type === 'url-test' || type === 'fallback' || type === 'load-balance';
  return {
    hidden: false,
    testUrl: DEFAULT_TEST_URL,
    interval: testing ? 300 : 0,
    timeout: 5000,
    tolerance: 0,
    lazy: true,
    emptyFallback: 'COMPATIBLE',
  };
}

interface ExpandContext {
  bag: DiagnosticBag;
  proxies: Map<string, EffectiveProxy>;
  isKnownMember: (name: string) => boolean;
  configProxyNames: string[];
  providerProxyNames: string[];
  providerMembers: Map<string, string[]>;
}

function expandGroup(def: ProxyGroup, path: string, ctx: ExpandContext): EffectiveGroup {
  const { bag } = ctx;
  const type = def.type.toLowerCase();
  const supported =
    type === 'select' || type === 'url-test' || type === 'fallback' || type === 'load-balance';
  if (!supported) {
    bag.warn(
      'group.unsupported',
      coreMessage(
        'The browser cannot use groups of type {0}. Treating this group as empty.',
        def.type,
      ),
      path,
    );
  }
  if (type === 'load-balance' && def.strategy && def.strategy !== 'consistent-hashing') {
    bag.info(
      'group.lb-strategy',
      coreMessage(
        'Using consistent hashing instead of the requested load-balancing strategy {0}',
        def.strategy,
      ),
      path,
    );
  }

  // YAML reads a filter such as 2024 as a number.
  const filter = def.filter ? compileNameFilter(String(def.filter)) : null;
  const exclude = def['exclude-filter'] ? compileNameFilter(String(def['exclude-filter'])) : null;
  if (filter && !filter.ok)
    bag.warn(
      'group.bad-filter',
      coreMessage('Ignored an invalid filter — {0}', filter.reason),
      path,
    );
  if (exclude && !exclude.ok)
    bag.warn(
      'group.bad-filter',
      coreMessage('Ignored an invalid exclude-filter — {0}', exclude.reason),
      path,
    );
  const excludeTypes = splitTypes(def['exclude-type']);

  const members: string[] = [];
  const push = (name: string) => {
    if (!members.includes(name)) members.push(name);
  };
  const accepts = (name: string, applyFilter: boolean) => {
    if (applyFilter && filter?.ok && !filter.test(name)) return false;
    if (exclude?.ok && exclude.test(name)) return false;
    const proxy = ctx.proxies.get(name);
    return !(proxy && matchesType(proxy.proxy.type, excludeTypes));
  };

  for (const name of def.proxies ?? []) {
    if (name === def.name) {
      bag.error('group.self-reference', coreMessage('Group {0} cannot include itself', name), path);
    } else if (!ctx.isKnownMember(name)) {
      bag.warn('group.unknown-member', coreMessage('Unknown group member {0}', name), path);
    } else if (accepts(name, false)) {
      push(name);
    }
  }

  const includeAll = def['include-all'] === true;
  const providers =
    includeAll || def['include-all-providers'] === true
      ? [...ctx.providerMembers.keys()]
      : (def.use ?? []);
  for (const provider of providers) {
    const names = ctx.providerMembers.get(provider);
    if (!names) {
      bag.warn('group.unknown-provider', coreMessage('Unknown proxy provider {0}', provider), path);
      continue;
    }
    names.filter((n) => accepts(n, true)).forEach(push);
  }
  if (includeAll || def['include-all-proxies'] === true) {
    [...ctx.configProxyNames]
      .sort((a, b) => a.localeCompare(b))
      .filter((n) => accepts(n, true))
      .forEach(push);
  }

  const defaults = groupDefaults(type);
  const group: EffectiveGroup = {
    ...defaults,
    name: def.name,
    type,
    supported,
    members,
    hidden: def.hidden === true,
    testUrl: typeof def.url === 'string' && def.url ? def.url : defaults.testUrl,
    interval:
      def.interval !== undefined ? Math.max(0, Number(def.interval) || 0) : defaults.interval,
    timeout: Number(def.timeout) > 0 ? Number(def.timeout) : defaults.timeout,
    tolerance: Number(def.tolerance) > 0 ? Number(def.tolerance) : defaults.tolerance,
    lazy: def.lazy !== false,
    emptyFallback: typeof def['empty-fallback'] === 'string' ? def['empty-fallback'] : 'COMPATIBLE',
  };
  if (def.icon) group.icon = String(def.icon);
  if (def['expected-status'] !== undefined) group.expectedStatus = def['expected-status'];
  if (def.strategy) group.strategy = String(def.strategy);
  if (def['default-selected']) group.defaultSelected = String(def['default-selected']);
  return group;
}

function pickPrimaryGroup(
  config: MihomoConfig,
  preferred: unknown,
  groups: Map<string, EffectiveGroup>,
): string | null {
  if (typeof preferred === 'string' && groups.has(preferred)) return preferred;
  for (const raw of [...(config.rules ?? [])].reverse()) {
    const parsed = parseRuleLine(raw);
    if (parsed.ok && parsed.rule.type === 'MATCH' && groups.has(parsed.rule.target)) {
      return parsed.rule.target;
    }
  }
  const firstSelect = [...groups.values()].find((g) => g.type === 'select');
  return firstSelect?.name ?? groups.keys().next().value ?? null;
}

/** Report group reference cycles and remove the member that closes each cycle. */
function breakCycles(groups: Map<string, EffectiveGroup>, bag: DiagnosticBag): void {
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (name: string) => {
    state.set(name, 'visiting');
    const group = groups.get(name)!;
    for (const member of [...group.members]) {
      if (!groups.has(member)) continue;
      const s = state.get(member);
      if (s === 'visiting') {
        group.members = group.members.filter((m) => m !== member);
        bag.error(
          'group.cycle',
          coreMessage('Removed member {1} to break a reference cycle in group {0}', name, member),
          name,
        );
      } else if (!s) {
        visit(member);
      }
    }
    state.set(name, 'done');
  };
  for (const name of groups.keys()) if (!state.has(name)) visit(name);
}

// Rules

function ruleProviderSpec(
  name: string,
  value: unknown,
  bag: DiagnosticBag,
): RuleProviderSpec | null {
  const path = `rule-providers.${name}`;
  if (!isPlainObject(value)) {
    bag.error('rule-provider.invalid', coreMessage('A rule provider must be a mapping'), path);
    return null;
  }
  const provider = value as RuleProvider;
  const behavior = normalizeBehavior(provider.behavior);
  if (!behavior) {
    bag.error(
      'rule-provider.behavior',
      coreMessage('Invalid rule provider behavior {0}', String(provider.behavior)),
      path,
    );
    return null;
  }
  const type = sourceType(provider.type);
  const spec: RuleProviderSpec = {
    name,
    type,
    behavior,
    format: inferFormat(provider.format, provider.url),
    interval: Number(provider.interval) > 0 ? Number(provider.interval) : 86400,
  };
  if (provider.url) spec.url = String(provider.url);
  const header = providerHeaders(provider.header);
  if (header) spec.header = header;
  if (type === 'inline') spec.payload = Array.isArray(provider.payload) ? provider.payload : [];
  if (type === 'http' && !spec.url)
    bag.error(
      'rule-provider.no-url',
      coreMessage('The HTTP rule provider is missing its URL'),
      path,
    );
  if (type === 'file') {
    bag.info(
      'rule-provider.file',
      coreMessage('Import the contents of file-based rule sets through the extension UI'),
      path,
    );
  }

  return spec;
}

/** Check the condition and any nested conditions. Return null when supported or a reason otherwise. */
function checkCondition(
  condition: RuleCondition,
  providers: Map<string, RuleProviderSpec>,
): string | null {
  const capability = RULE_TYPES[condition.type];
  if (!capability) return coreMessage('Unknown rule type {0}', condition.type);
  if (
    capability.level === 'ignored' ||
    capability.level === 'unsupported' ||
    capability.level === 'planned'
  ) {
    return coreMessage('{0} — {1}', condition.type, localizedNote(capability.note));
  }
  if (condition.src)
    return coreMessage('The src parameter requires a source IP, which browsers do not expose');
  if (condition.type === 'RULE-SET' && !providers.has(condition.payload)) {
    return coreMessage('Rule set {0} does not exist', condition.payload);
  }
  if (LOGIC_TYPES.has(condition.type)) {
    for (const child of condition.children ?? []) {
      const reason = checkCondition(child, providers);
      if (reason) return coreMessage('Unsupported child condition — {0}', reason);
    }
  }
  return null;
}

const LAN_CODES = new Set(['lan', 'private']);

function registerImplicitProviders(
  condition: RuleCondition,
  providers: Map<string, RuleProviderSpec>,
  base: string,
): void {
  if (condition.type === 'GEOSITE') {
    const name = condition.payload.toLowerCase();
    const key = `geosite:${name}`;
    if (!providers.has(key)) {
      providers.set(key, {
        name: key,
        type: 'http',
        behavior: 'domain',
        format: 'text',
        url: `${base}/geosite/${encodeURIComponent(name)}.list`,
        interval: 86400 * 3,
        implicit: 'geosite',
      });
    }
  } else if (condition.type === 'GEOIP' && !LAN_CODES.has(condition.payload.toLowerCase())) {
    const code = condition.payload.toLowerCase();
    const key = `geoip:${code}`;
    if (!providers.has(key)) {
      providers.set(key, {
        name: key,
        type: 'http',
        behavior: 'ipcidr',
        format: 'text',
        url: `${base}/geoip/${encodeURIComponent(code)}.list`,
        interval: 86400 * 3,
        implicit: 'geoip',
      });
    }
  }
  for (const child of condition.children ?? []) registerImplicitProviders(child, providers, base);
}

/** Contents of an inline rule set. */
export function inlineRuleSetEntries(spec: RuleProviderSpec): string[] {
  return fromPayload(spec.payload ?? [], spec.behavior).entries;
}
