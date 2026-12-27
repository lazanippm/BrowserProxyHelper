/**
 * Compile the effective config, runtime state and rule sets into a RoutingTable (ARCHITECTURE §§5.2–5.4).
 * Index each type of condition by rule number. The lowest matching number wins, preserving first-match semantics.
 */
import { coreMessage } from '../i18n/messages.ts';
import { DiagnosticBag, type Diagnostic } from '../diagnostics.ts';
import { orderByDelay, orderForFallback, pickUrlTest, type HealthMap } from '../health/index.ts';
import type { Mode } from '../model/types.ts';
import { parseCondition, type RuleCondition } from '../parse/rule.ts';
import type { RuleSetContent } from '../parse/rule-set.ts';
import {
  GLOBAL_GROUP,
  inlineRuleSetEntries,
  type EffectiveConfig,
  type EffectiveGroup,
  type EffectiveProxy,
  type ResolvedRule,
} from '../resolve/index.ts';
import type { LogicNode, MatchSet, RoutingTable } from '../runtime/index.ts';
import { parseDomainPattern } from '../util/domain.ts';
import { parseCidr, parseIPv4, PRIVATE_CIDRS } from '../util/ip.ts';
import { parsePortRanges } from '../util/ports.ts';
import { globToRegexSource, goRegexToJs } from '../util/regex.ts';
import { buildIpv4Segments, buildIpv6Segments, emptySegments, type Interval } from './segments.ts';

/** Blackhole proxy used for REJECT (ADR-005, verified in S6). */
export const DEFAULT_BLACKHOLE = 'PROXY 127.0.0.1:9';
/** Bypass single-label hosts, localhost, *.local and private or reserved addresses by default. */
export const DEFAULT_BYPASS = ['<local>', 'localhost', '*.local', ...PRIVATE_CIDRS];

export interface CompileState {
  /** Per-group selection, set by the user for select groups and by probes for url-test groups. */
  selected: Record<string, string | undefined>;
  /** Health records keyed by proxy name. */
  health: HealthMap;
}

export interface CompileInput {
  config: EffectiveConfig;
  mode: Mode;
  state: CompileState;
  /** Downloaded rule sets, including implicit geosite:xx and geoip:xx lists. */
  ruleSets: Record<string, RuleSetContent | undefined>;
  blackhole?: string;
  /** Maximum length of the failover list for url-test and fallback groups. */
  maxChain?: number;
}

export interface GroupStatus {
  name: string;
  type: string;
  /** Active member, or null for load balancing. */
  now: string | null;
  /** Usable members ordered by latency for url-test or by health and configured order for fallback. */
  order: string[];
  /** Why the group is empty. */
  empty?: 'filtered' | 'unsupported';
}

export interface RuleMeta {
  raw: string;
  origin: ResolvedRule['origin'];
  target: string | null;
  skip?: string;
}

export interface CompileMeta {
  rules: RuleMeta[];
  groups: Record<string, GroupStatus>;
  /** Probe tokens keyed by proxy name. */
  probeTokens: Record<string, string>;
  /** Referenced rule sets with no data yet. */
  missingRuleSets: string[];
  /** Path through groups to a proxy, keyed by rule target. */
  via: Record<string, string[]>;
  /** Proxy names behind the emitted PAC entries, including failover and load balancing. */
  exits: Record<string, string[]>;
  /** Selection path for global mode. */
  globalVia: string[];
}

export interface CompileResult {
  table: RoutingTable;
  meta: CompileMeta;
  diagnostics: Diagnostic[];
}

interface Outbound {
  pac: string;
  proxy?: string;
}

interface Resolution {
  /** PAC entries in failover order. */
  entries: Outbound[];
  /** One entry per load-balancing member. */
  balance?: Outbound[];
  via: string[];
}

const DIRECT_NAMES = new Set(['DIRECT', 'COMPATIBLE']);
const REJECT_NAMES = new Set(['REJECT', 'REJECT-DROP']);

export function pacEntry(proxy: EffectiveProxy): string | null {
  if (!proxy.usable || !proxy.kind) return null;
  if (proxy.kind === 'DIRECT') return 'DIRECT';
  const server = String(proxy.proxy.server);
  const host = server.includes(':') && !server.startsWith('[') ? `[${server}]` : server;
  return `${proxy.kind} ${host}:${Number(proxy.proxy.port)}`;
}

function emptyMatchSet(): MatchSet {
  return {
    exact: {},
    suffix: {},
    subdomain: {},
    oneLevel: {},
    plainHost: false,
    patterns: [],
    ipv4: emptySegments(),
    ipv6: emptySegments(),
  };
}

export function compileRouting(input: CompileInput): CompileResult {
  const bag = new DiagnosticBag();
  const { config, state } = input;
  const blackhole = input.blackhole ?? DEFAULT_BLACKHOLE;
  const maxChain = Math.max(1, input.maxChain ?? 4);
  const ruleCount = config.rules.length;

  const table: RoutingTable = {
    v: 1,
    mode: input.mode,
    outbounds: [],
    globalTarget: 0,
    fallbackTarget: 0,
    ruleCount,
    matchAll: ruleCount,
    targets: [],
    exact: {},
    suffix: {},
    subdomain: {},
    oneLevel: {},
    plainHost: ruleCount,
    keywords: [],
    patterns: [],
    regexRules: [],
    ipv4: emptySegments(),
    ipv6: emptySegments(),
    resolveFrom: ruleCount,
    ports: [],
    logic: [],
    sets: [],
    loadBalance: [],
    bypass: {
      exact: {},
      suffix: {},
      plainHost: false,
      ipv4: emptySegments(),
      ipv6: emptySegments(),
    },
    probe: {},
    localResolve: config.settings.localResolve,
  };
  const meta: CompileMeta = {
    rules: [],
    groups: {},
    probeTokens: {},
    missingRuleSets: [],
    via: {},
    exits: {},
    globalVia: [],
  };

  // Outbounds
  const outboundIndex = new Map<string, number>();
  const intern = (pac: string): number => {
    let index = outboundIndex.get(pac);
    if (index === undefined) {
      index = table.outbounds.length;
      table.outbounds.push(pac);
      outboundIndex.set(pac, index);
    }
    return index;
  };
  const balanceIndex = new Map<string, number>();

  const memo = new Map<string, Resolution | null>();
  const healthOf = (name: string, resolution: Resolution) =>
    state.health[name] ?? state.health[resolution.via[resolution.via.length - 1] ?? ''];

  const resolveName = (name: string, stack: string[]): Resolution | null => {
    if (DIRECT_NAMES.has(name)) return { entries: [{ pac: 'DIRECT' }], via: [name] };
    if (REJECT_NAMES.has(name)) return { entries: [{ pac: blackhole }], via: [name] };
    const proxy = config.proxies.get(name);
    if (proxy) {
      const entry = pacEntry(proxy);
      return entry ? { entries: [{ pac: entry, proxy: name }], via: [name] } : null;
    }
    const group = config.groups.get(name);
    if (!group || stack.includes(name)) return null;
    if (memo.has(name)) return memo.get(name) ?? null;
    const result = resolveGroup(group, [...stack, name]);
    memo.set(name, result);
    return result;
  };

  const resolveGroup = (group: EffectiveGroup, stack: string[]): Resolution => {
    const usable: Array<{ name: string; res: Resolution }> = [];
    if (group.supported) {
      for (const member of group.members) {
        const res = resolveName(member, stack);
        if (res) usable.push({ name: member, res });
      }
    }
    const status: GroupStatus = { name: group.name, type: group.type, now: null, order: [] };
    meta.groups[group.name] = status;

    if (!usable.length) {
      const filtered = group.supported && group.members.length === 0;
      status.empty = filtered ? 'filtered' : 'unsupported';
      if (filtered) {
        const fallback = resolveName(group.emptyFallback, stack) ?? {
          entries: [{ pac: 'DIRECT' }],
          via: ['DIRECT'],
        };
        bag.info(
          'group.empty-filtered',
          coreMessage(
            'Filtering removed all members of group {0}. Using {1}.',
            group.name,
            group.emptyFallback,
          ),
          group.name,
        );
        return { ...fallback, via: [group.name, ...fallback.via] };
      }
      const reject = config.settings.emptyGroup === 'reject';
      bag.warn(
        'group.no-usable-member',
        reject
          ? coreMessage(
              'Group {0} has no usable proxies. Traffic is blocked to avoid an unintended direct connection.',
              group.name,
            )
          : coreMessage('Group {0} has no usable proxies. Connecting directly.', group.name),
        group.name,
      );
      return {
        entries: [{ pac: reject ? blackhole : 'DIRECT' }],
        via: [group.name, reject ? 'REJECT' : 'DIRECT'],
      };
    }

    const names = usable.map((u) => u.name);
    const byName = new Map(usable.map((u) => [u.name, u.res]));
    const health: HealthMap = {};
    for (const u of usable) health[u.name] = healthOf(u.name, u.res);
    const chainOf = (ordered: string[]) => {
      const entries: Outbound[] = [];
      for (const name of ordered) {
        const res = byName.get(name)!;
        for (const entry of res.balance ? [res.entries[0]!] : res.entries) {
          if (!entries.some((candidate) => candidate.pac === entry.pac)) entries.push(entry);
        }
        if (entries.length >= maxChain) break;
      }
      return entries.slice(0, maxChain);
    };

    if (group.type === 'load-balance') {
      status.order = names;
      const balance = usable.map((u) => u.res.entries[0]!);
      return { entries: [balance[0]!], balance, via: [group.name] };
    }
    if (group.type === 'url-test') {
      const now =
        pickUrlTest(names, health, state.selected[group.name], group.tolerance) ?? names[0]!;
      const order = [now, ...orderByDelay(names, health).filter((n) => n !== now)];
      status.now = now;
      status.order = order;
      return { entries: chainOf(order), via: [group.name, ...byName.get(now)!.via] };
    }
    if (group.type === 'fallback') {
      const order = orderForFallback(names, health);
      status.now = order[0]!;
      status.order = order;
      return { entries: chainOf(order), via: [group.name, ...byName.get(order[0]!)!.via] };
    }
    // select
    const selected = state.selected[group.name];
    const now =
      (selected && byName.has(selected) && selected) ||
      (group.defaultSelected && byName.has(group.defaultSelected) && group.defaultSelected) ||
      names[0]!;
    if (selected && selected !== now) {
      bag.info(
        'group.selection-unavailable',
        coreMessage(
          'The selection {1} in group {0} is unavailable. Using {2}.',
          group.name,
          selected,
          now,
        ),
        group.name,
      );
    }
    status.now = now;
    status.order = names;
    const res = byName.get(now)!;
    return { ...res, via: [group.name, ...res.via] };
  };

  const targetOf = (name: string): number => {
    const res: Resolution = resolveName(name, []) ?? {
      entries: [{ pac: blackhole }],
      via: [name, 'REJECT'],
    };
    meta.via[name] = res.via;
    if (!Object.hasOwn(meta.exits, name)) {
      meta.exits[name] = (res.balance ?? res.entries).flatMap(({ proxy }) =>
        proxy ? [proxy] : [],
      );
    }
    if (res.balance) {
      let index = balanceIndex.get(name);
      if (index === undefined) {
        index = table.loadBalance.length;
        table.loadBalance.push(res.balance.map(({ pac }) => intern(pac)));
        balanceIndex.set(name, index);
      }
      return -(index + 1);
    }
    return intern(res.entries.map(({ pac }) => pac).join('; '));
  };

  table.fallbackTarget = intern('DIRECT');

  // Resolve all groups so the UI can show the status of each one.
  for (const name of config.groups.keys()) resolveName(name, []);
  table.globalTarget = targetOf(GLOBAL_GROUP);
  meta.globalVia = meta.via[GLOBAL_GROUP] ?? [];

  // Assign one probe token per usable proxy, excluding DIRECT.
  let tokenCounter = 0;
  for (const proxy of config.proxies.values()) {
    const entry = pacEntry(proxy);
    if (!entry || entry === 'DIRECT') continue;
    const token = `p${tokenCounter++}`;
    table.probe[token] = intern(entry);
    meta.probeTokens[proxy.name] = token;
  }

  // Rules
  const ipv4: Array<Interval<number>> = [];
  const ipv6: Array<Interval<string>> = [];
  const patternIndex = new Map<string, number>();
  const addPattern = (source: string, flags: string): number => {
    const key = `${flags}/${source}`;
    let index = patternIndex.get(key);
    if (index === undefined) {
      index = table.patterns.length;
      table.patterns.push([source, flags]);
      patternIndex.set(key, index);
    }
    return index;
  };
  const setMin = (map: Record<string, number>, key: string, index: number) => {
    if (key === '__proto__') return;
    const current = Object.prototype.hasOwnProperty.call(map, key) ? map[key]! : Infinity;
    if (index < current) map[key] = index;
  };
  const resolveAllowed = (cond: RuleCondition, index: number) => {
    if (!cond.noResolve && index < table.resolveFrom) table.resolveFrom = index;
  };

  const ruleSetEntries = (name: string): RuleSetContent | null => {
    const spec = config.ruleProviders.get(name);
    if (spec?.type === 'inline')
      return { behavior: spec.behavior, entries: inlineRuleSetEntries(spec) };
    const content = input.ruleSets[name];
    if (!content) {
      if (!meta.missingRuleSets.includes(name)) meta.missingRuleSets.push(name);
      return null;
    }
    return content;
  };

  const addDomainEntry = (entry: string, index: number, set?: MatchSet) => {
    const pattern = parseDomainPattern(entry);
    if (!pattern) return;
    const target = set ?? table;
    switch (pattern.kind) {
      case 'exact':
        setMin(target.exact, pattern.value, index);
        break;
      case 'suffix':
        setMin(target.suffix, pattern.value, index);
        break;
      case 'subdomain':
        setMin(target.subdomain, pattern.value, index);
        break;
      case 'one-level':
        setMin(target.oneLevel, pattern.value, index);
        break;
      case 'plain-host':
        if (set) set.plainHost = true;
        else table.plainHost = Math.min(table.plainHost, index);
        break;
      case 'regex': {
        const p = addPattern(pattern.source, '');
        if (set) set.patterns.push(p);
        else table.regexRules.push([p, index]);
        break;
      }
    }
  };

  const addCidrEntry = (
    entry: string,
    index: number,
    v4: Array<Interval<number>>,
    v6: Array<Interval<string>>,
  ) => {
    const cidr = parseCidr(entry);
    if (!cidr) return false;
    if (cidr.v === 4) v4.push({ ...cidr.range, rule: index });
    else v6.push({ ...cidr.range, rule: index });
    return true;
  };

  const buildSet = (content: RuleSetContent): MatchSet => {
    const set = emptyMatchSet();
    const v4: Array<Interval<number>> = [];
    const v6: Array<Interval<string>> = [];
    for (const entry of content.entries) {
      if (content.behavior === 'domain') addDomainEntry(entry, 0, set);
      else addCidrEntry(entry, 0, v4, v6);
    }
    set.ipv4 = buildIpv4Segments(v4);
    set.ipv6 = buildIpv6Segments(v6);
    return set;
  };

  const compileLogic = (cond: RuleCondition): LogicNode => {
    const payload = cond.payload.toLowerCase();
    const resolve = !cond.noResolve;
    switch (cond.type) {
      case 'DOMAIN':
        return { t: 'dom', v: payload };
      case 'DOMAIN-SUFFIX':
        return { t: 'suf', v: payload.replace(/^\./, '') };
      case 'DOMAIN-KEYWORD':
        return { t: 'kw', v: payload };
      case 'DOMAIN-WILDCARD':
        return { t: 're', i: addPattern(globToRegexSource(payload), '') };
      case 'DOMAIN-REGEX': {
        const regex = goRegexToJs(cond.payload);
        return regex.ok
          ? { t: 're', i: addPattern(regex.regex.source, regex.regex.flags) }
          : { t: 'false' };
      }
      case 'IP-CIDR': {
        const cidr = parseCidr(cond.payload);
        if (!cidr) return { t: 'false' };
        return cidr.v === 4
          ? { t: 'ip4', s: cidr.range.start, e: cidr.range.end, r: resolve }
          : { t: 'ip6', s: cidr.range.start, e: cidr.range.end, r: resolve };
      }
      case 'IP-SUFFIX': {
        const [address = '', bitsText = '32'] = cond.payload.split('/');
        const ip = parseIPv4(address);
        const bits = Number(bitsText);
        if (ip === null || !(bits >= 0 && bits <= 32)) return { t: 'false' };
        const m = 2 ** bits;
        return { t: 'ip4suf', v: ip % m, m, r: resolve };
      }
      case 'DST-PORT': {
        const ranges = parsePortRanges(cond.payload) ?? [];
        return { t: 'or', c: ranges.map(([lo, hi]) => ({ t: 'port', lo, hi })) };
      }
      case 'NETWORK':
        return { t: payload === 'tcp' ? 'true' : 'false' };
      case 'MATCH':
        return { t: 'true' };
      case 'GEOSITE':
      case 'GEOIP':
      case 'RULE-SET': {
        if (cond.type === 'GEOIP' && (payload === 'lan' || payload === 'private')) {
          const set = buildSet({ behavior: 'ipcidr', entries: PRIVATE_CIDRS });
          table.sets.push(set);
          return { t: 'set', i: table.sets.length - 1, r: resolve };
        }
        const key =
          cond.type === 'RULE-SET'
            ? cond.payload
            : `${cond.type === 'GEOSITE' ? 'geosite' : 'geoip'}:${payload}`;
        const content = ruleSetEntries(key);
        if (!content) return { t: 'false' };
        if (content.behavior === 'classical') {
          const children: LogicNode[] = [];
          for (const line of content.entries) {
            const child = parseCondition(line);
            if (child) children.push(compileLogic(child));
          }
          return { t: 'or', c: children };
        }
        table.sets.push(buildSet(content));
        return { t: 'set', i: table.sets.length - 1, r: resolve };
      }
      case 'AND':
      case 'OR':
        return {
          t: cond.type === 'AND' ? 'and' : 'or',
          c: (cond.children ?? []).map(compileLogic),
        };
      case 'NOT':
        return { t: 'not', c: (cond.children ?? []).slice(0, 1).map(compileLogic) };
      default:
        return { t: 'false' };
    }
  };

  /** Index a condition. All entries in a classical rule set share the parent rule number. */
  const addCondition = (cond: RuleCondition, index: number, path: string): void => {
    const payload = cond.payload.toLowerCase();
    switch (cond.type) {
      case 'DOMAIN':
        setMin(table.exact, payload, index);
        return;
      case 'DOMAIN-SUFFIX':
        setMin(table.suffix, payload.replace(/^\./, ''), index);
        return;
      case 'DOMAIN-KEYWORD':
        table.keywords.push([payload, index]);
        return;
      case 'DOMAIN-WILDCARD':
        table.regexRules.push([addPattern(globToRegexSource(payload), ''), index]);
        return;
      case 'DOMAIN-REGEX': {
        const regex = goRegexToJs(cond.payload);
        if (!regex.ok) {
          bag.warn(
            'rule.bad-regex',
            coreMessage('Invalid DOMAIN-REGEX pattern {1} ({0})', regex.reason, cond.payload),
            path,
          );
          return;
        }
        table.regexRules.push([addPattern(regex.regex.source, regex.regex.flags), index]);
        return;
      }
      case 'IP-CIDR':
        if (addCidrEntry(cond.payload, index, ipv4, ipv6)) resolveAllowed(cond, index);
        else
          bag.warn('rule.bad-cidr', coreMessage('Invalid IP-CIDR value {0}', cond.payload), path);
        return;
      case 'GEOIP': {
        const entries =
          payload === 'lan' || payload === 'private'
            ? PRIVATE_CIDRS
            : (ruleSetEntries(`geoip:${payload}`)?.entries ?? []);
        for (const entry of entries) addCidrEntry(entry, index, ipv4, ipv6);
        if (entries.length) resolveAllowed(cond, index);
        return;
      }
      case 'GEOSITE': {
        const content = ruleSetEntries(`geosite:${payload}`);
        for (const entry of content?.entries ?? []) addDomainEntry(entry, index);
        return;
      }
      case 'RULE-SET': {
        const content = ruleSetEntries(cond.payload);
        if (!content) return;
        if (content.behavior === 'domain') {
          for (const entry of content.entries) addDomainEntry(entry, index);
        } else if (content.behavior === 'ipcidr') {
          let added = false;
          for (const entry of content.entries)
            added = addCidrEntry(entry, index, ipv4, ipv6) || added;
          if (added) resolveAllowed(cond, index);
        } else {
          for (const line of content.entries) {
            const child = parseCondition(line);
            if (child && child.type !== 'RULE-SET') addCondition(child, index, path);
          }
        }
        return;
      }
      case 'DST-PORT':
        for (const [lo, hi] of parsePortRanges(cond.payload) ?? [])
          table.ports.push([lo, hi, index]);
        return;
      case 'NETWORK':
        if (payload === 'tcp') table.matchAll = Math.min(table.matchAll, index);
        return;
      case 'MATCH':
        table.matchAll = Math.min(table.matchAll, index);
        return;
      case 'IP-SUFFIX':
      case 'AND':
      case 'OR':
      case 'NOT':
        table.logic.push([index, compileLogic(cond)]);
        return;
      default:
        return;
    }
  };

  for (const resolved of config.rules) {
    const index = resolved.index;
    const ruleMeta: RuleMeta = { raw: resolved.raw, origin: resolved.origin, target: null };
    if (resolved.skip) ruleMeta.skip = resolved.skip;
    meta.rules.push(ruleMeta);
    if (resolved.skip || !resolved.rule) {
      table.targets[index] = table.fallbackTarget;
      continue;
    }
    ruleMeta.target = resolved.rule.target;
    table.targets[index] = targetOf(resolved.rule.target);
    addCondition(resolved.rule, index, coreMessage('Rule {0}', index + 1));
  }

  table.ipv4 = buildIpv4Segments(ipv4);
  table.ipv6 = buildIpv6Segments(ipv6);
  table.keywords.sort((a, b) => a[1] - b[1]);
  table.regexRules.sort((a, b) => a[1] - b[1]);
  table.ports.sort((a, b) => a[2] - b[2]);
  table.logic.sort((a, b) => a[0] - b[0]);

  if (meta.missingRuleSets.length) {
    bag.info(
      'rule-set.missing',
      coreMessage(
        'Rules are inactive until these rule sets finish downloading — {0}',
        meta.missingRuleSets.join(', '),
      ),
    );
  }

  // Bypass list
  const bypassV4: Array<Interval<number>> = [];
  const bypassV6: Array<Interval<string>> = [];
  for (const raw of [...DEFAULT_BYPASS, ...config.settings.bypass]) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '<local>') {
      table.bypass.plainHost = true;
      continue;
    }
    if (addCidrEntry(entry, 0, bypassV4, bypassV6)) continue;
    const pattern = parseDomainPattern(entry);
    if (!pattern) {
      bag.warn(
        'bypass.invalid',
        coreMessage('Invalid bypass entry {0}', raw),
        'x-proxyhelper.bypass',
      );
    } else if (pattern.kind === 'exact') {
      table.bypass.exact[pattern.value] = 0;
    } else if (pattern.kind === 'plain-host') {
      table.bypass.plainHost = true;
    } else if (pattern.kind === 'regex') {
      bag.warn(
        'bypass.unsupported',
        coreMessage('The bypass list does not support an asterisk in the middle of {0}', raw),
        'x-proxyhelper.bypass',
      );
    } else {
      table.bypass.suffix[pattern.value] = 0;
    }
  }
  table.bypass.ipv4 = buildIpv4Segments(bypassV4);
  table.bypass.ipv6 = buildIpv6Segments(bypassV6);

  return { table, meta, diagnostics: bag.items };
}
