/**
 * Routing runtime (ARCHITECTURE §§5.3 and 5.5, ADR-004).
 *
 * Two execution paths share this implementation.
 * 1. Chromium embeds createRuntime.toString() and the routing table in a PAC script.
 * 2. Firefox proxy.onRequest and the background route inspector call createRuntime() directly.
 *
 * Implementation constraints
 * - Keep createRuntime self-contained for serialization. Do not import modules or capture external variables.
 * - Chromium may rerun PAC during DNS lookups. Avoid mutation, randomness and clock access.
 * - Limit features to the PAC environment. Use dnsResolve only in PAC and only with explicit permission.
 */

/** Disjoint ranges sorted by start and end, each with the lowest matching rule number. */
export interface Segments<K> {
  start: K[];
  end: K[];
  rule: number[];
}

export type LogicNode =
  | { t: 'true' }
  | { t: 'false' }
  | { t: 'dom'; v: string }
  | { t: 'suf'; v: string }
  | { t: 'kw'; v: string }
  | { t: 're'; i: number }
  | { t: 'ip4'; s: number; e: number; r: boolean }
  | { t: 'ip6'; s: string; e: string; r: boolean }
  | { t: 'ip4suf'; v: number; m: number; r: boolean }
  | { t: 'port'; lo: number; hi: number }
  | { t: 'set'; i: number; r: boolean }
  | { t: 'and'; c: LogicNode[] }
  | { t: 'or'; c: LogicNode[] }
  | { t: 'not'; c: LogicNode[] };

/** Standalone domain or ipcidr rule set used inside a logical expression. */
export interface MatchSet {
  exact: Record<string, number>;
  suffix: Record<string, number>;
  subdomain: Record<string, number>;
  oneLevel: Record<string, number>;
  plainHost: boolean;
  patterns: number[];
  ipv4: Segments<number>;
  ipv6: Segments<string>;
}

export interface RoutingTable {
  v: 1;
  mode: 'rule' | 'global' | 'direct';
  /** PAC return strings, e.g. HTTPS a.com:443; HTTPS b.com:443 or DIRECT. */
  outbounds: string[];
  /** Global mode target. Nonnegative values index outbounds, negative values encode a load-balancing group as -(k+1). */
  globalTarget: number;
  /** Outbound used when no rule matches. */
  fallbackTarget: number;
  ruleCount: number;
  /** Index of the first MATCH or equivalent rule, or ruleCount if absent. */
  matchAll: number;
  /** Outbound by rule number. */
  targets: number[];
  exact: Record<string, number>;
  suffix: Record<string, number>;
  subdomain: Record<string, number>;
  oneLevel: Record<string, number>;
  /** Index of the * rule for single-label hosts, or ruleCount if absent. */
  plainHost: number;
  /** [keyword, rule number] pairs in ascending rule order. */
  keywords: Array<[string, number]>;
  /** Shared regular expressions as [source, flags]. */
  patterns: Array<[string, string]>;
  /** [regex index, rule number] pairs in ascending rule order. */
  regexRules: Array<[number, number]>;
  ipv4: Segments<number>;
  ipv6: Segments<string>;
  /** Lowest IP rule number allowing local DNS, or ruleCount if absent. */
  resolveFrom: number;
  /** [low port, high port, rule number] tuples in ascending rule order. */
  ports: Array<[number, number, number]>;
  /** [rule number, expression] pairs in ascending rule order. */
  logic: Array<[number, LogicNode]>;
  sets: MatchSet[];
  /** Member outbound indices for each load-balancing group. */
  loadBalance: number[][];
  bypass: {
    exact: Record<string, number>;
    suffix: Record<string, number>;
    plainHost: boolean;
    ipv4: Segments<number>;
    ipv6: Segments<string>;
  };
  /** Outbound index by probe token (ADR-006). */
  probe: Record<string, number>;
  /** Allow PAC to call dnsResolve for domain names (ADR-008). */
  localResolve: boolean;
}

export interface Runtime {
  /** Return the matching rule number or -1 if none matches. */
  matchRule(table: RoutingTable, url: string, host: string): number;
  /** Return the PAC result string. */
  route(table: RoutingTable, url: string, host: string): string;
  /** Check whether the host is on the bypass list. */
  isBypassed(table: RoutingTable, host: string): boolean;
  /** Resolve the target for a host. Negative targets select a load-balancing group. */
  resolveTarget(table: RoutingTable, target: number, host: string): string;
}

/** DNS helper available only in a PAC environment. */
declare const dnsResolve: ((host: string) => string | null) | undefined;

interface MatchContext {
  host: string;
  url: string;
  port: number;
  ip4: number;
  ip6: string | null;
  ipDone: boolean;
}

export function createRuntime(): Runtime {
  function has(object: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(object, key);
  }
  const NONE = 1e9;
  const regexCache = typeof WeakMap === 'function' ? new WeakMap<RoutingTable, RegExp[]>() : null;

  function normalizeHost(host: string): string {
    let h = String(host).toLowerCase();
    if (h.charAt(0) === '[' && h.charAt(h.length - 1) === ']') h = h.substring(1, h.length - 1);
    if (h.charAt(h.length - 1) === '.') h = h.substring(0, h.length - 1);
    return h;
  }

  function parseIPv4(h: string): number {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (!m) return -1;
    let value = 0;
    for (let i = 1; i <= 4; i++) {
      const octet = +(m[i] as string);
      if (octet > 255) return -1;
      value = value * 256 + octet;
    }
    return value;
  }

  function pad4(group: string): string {
    while (group.length < 4) group = '0' + group;
    return group.toLowerCase();
  }

  function parseIPv6(text: string): string | null {
    let input = text;
    const zone = input.indexOf('%');
    if (zone >= 0) input = input.substring(0, zone);
    if (input.indexOf(':') < 0) return null;
    let tail: string[] = [];
    const embedded = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(input);
    if (embedded) {
      const v4 = parseIPv4(embedded[2] as string);
      if (v4 < 0) return null;
      tail = [Math.floor(v4 / 65536).toString(16), (v4 % 65536).toString(16)];
      input = embedded[1] as string;
      if (input.substring(input.length - 2) !== '::') input = input.substring(0, input.length - 1);
    }
    const parts = input.split('::');
    if (parts.length > 2) return null;
    const head = parts[0] ? parts[0].split(':') : [];
    const rest = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
    const explicit = head.concat(rest, tail);
    for (let i = 0; i < explicit.length; i++) {
      if (!/^[0-9a-f]{1,4}$/i.test(explicit[i] as string)) return null;
    }
    let groups: string[];
    if (parts.length === 2) {
      const missing = 8 - explicit.length;
      if (missing < 1) return null;
      const zeros: string[] = [];
      for (let z = 0; z < missing; z++) zeros.push('0');
      groups = head.concat(zeros, rest, tail);
    } else {
      if (explicit.length !== 8) return null;
      groups = explicit;
    }
    let out = '';
    for (let g = 0; g < groups.length; g++) out += pad4(groups[g] as string);
    return out;
  }

  function findSegment<K>(segments: Segments<K>, key: K): number {
    let lo = 0;
    let hi = segments.start.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (key < (segments.start[mid] as K)) hi = mid - 1;
      else if (key > (segments.end[mid] as K)) lo = mid + 1;
      else return segments.rule[mid] as number;
    }
    return NONE;
  }

  function portOf(url: string): number {
    const m = /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)(?::(\d+))?/i.exec(url);
    if (!m) return 0;
    if (m[3]) return +m[3];
    const scheme = (m[1] as string).toLowerCase();
    if (scheme === 'https' || scheme === 'wss') return 443;
    if (scheme === 'ftp') return 21;
    return 80;
  }

  function regexes(table: RoutingTable): RegExp[] {
    const cached = regexCache ? regexCache.get(table) : undefined;
    if (cached) return cached;
    const list: RegExp[] = [];
    for (let i = 0; i < table.patterns.length; i++) {
      const pattern = table.patterns[i] as [string, string];
      list.push(new RegExp(pattern[0], pattern[1]));
    }
    if (regexCache) regexCache.set(table, list);
    return list;
  }

  function hostIps(table: RoutingTable, ctx: MatchContext, allowResolve: boolean): void {
    if (ctx.ipDone) return;
    ctx.ip4 = parseIPv4(ctx.host);
    ctx.ip6 = ctx.ip4 < 0 ? parseIPv6(ctx.host) : null;
    if (ctx.ip4 >= 0 || ctx.ip6) {
      ctx.ipDone = true;
      return;
    }
    if (!allowResolve || !table.localResolve || typeof dnsResolve !== 'function') return;
    ctx.ipDone = true;
    const address = dnsResolve(ctx.host);
    if (!address) return;
    ctx.ip4 = parseIPv4(address);
    ctx.ip6 = ctx.ip4 < 0 ? parseIPv6(address) : null;
  }

  function domainInSet(set: MatchSet, host: string, compiled: RegExp[]): boolean {
    if (has(set.exact, host)) return true;
    let current = host;
    let first = true;
    for (;;) {
      if (has(set.suffix, current)) return true;
      if (!first && has(set.subdomain, current)) return true;
      const dot = current.indexOf('.');
      if (dot < 0) break;
      current = current.substring(dot + 1);
      first = false;
    }
    const firstDot = host.indexOf('.');
    if (firstDot > 0 && has(set.oneLevel, host.substring(firstDot + 1))) return true;
    if (firstDot < 0 && set.plainHost) return true;
    for (let i = 0; i < set.patterns.length; i++) {
      if ((compiled[set.patterns[i] as number] as RegExp).test(host)) return true;
    }
    return false;
  }

  function evalNode(table: RoutingTable, node: LogicNode, ctx: MatchContext): boolean {
    let i;
    switch (node.t) {
      case 'true':
        return true;
      case 'false':
        return false;
      case 'dom':
        return ctx.host === node.v;
      case 'suf':
        return (
          ctx.host === node.v ||
          (ctx.host.length > node.v.length &&
            ctx.host.substring(ctx.host.length - node.v.length - 1) === '.' + node.v)
        );
      case 'kw':
        return ctx.host.indexOf(node.v) >= 0;
      case 're':
        return (regexes(table)[node.i] as RegExp).test(ctx.host);
      case 'ip4':
        hostIps(table, ctx, node.r);
        return ctx.ip4 >= node.s && ctx.ip4 <= node.e;
      case 'ip6':
        hostIps(table, ctx, node.r);
        return ctx.ip6 !== null && ctx.ip6 >= node.s && ctx.ip6 <= node.e;
      case 'ip4suf':
        hostIps(table, ctx, node.r);
        return ctx.ip4 >= 0 && ctx.ip4 % node.m === node.v;
      case 'port':
        if (ctx.port < 0) ctx.port = portOf(ctx.url);
        return ctx.port >= node.lo && ctx.port <= node.hi;
      case 'set': {
        const set = table.sets[node.i] as MatchSet;
        if (domainInSet(set, ctx.host, regexes(table))) return true;
        if (!set.ipv4.start.length && !set.ipv6.start.length) return false;
        hostIps(table, ctx, node.r);
        if (ctx.ip4 >= 0) return findSegment(set.ipv4, ctx.ip4) < NONE;
        return ctx.ip6 !== null && findSegment(set.ipv6, ctx.ip6) < NONE;
      }
      case 'and':
        for (i = 0; i < node.c.length; i++)
          if (!evalNode(table, node.c[i] as LogicNode, ctx)) return false;
        return true;
      case 'or':
        for (i = 0; i < node.c.length; i++)
          if (evalNode(table, node.c[i] as LogicNode, ctx)) return true;
        return false;
      case 'not':
        return !evalNode(table, node.c[0] as LogicNode, ctx);
    }
    return false;
  }

  function matchRule(table: RoutingTable, url: string, rawHost: string): number {
    const host = normalizeHost(rawHost);
    let best = table.matchAll;
    let value: number;
    let i: number;

    if (has(table.exact, host)) {
      value = table.exact[host] as number;
      if (value < best) best = value;
    }
    let current = host;
    let first = true;
    for (;;) {
      if (has(table.suffix, current)) {
        value = table.suffix[current] as number;
        if (value < best) best = value;
      }
      if (!first && has(table.subdomain, current)) {
        value = table.subdomain[current] as number;
        if (value < best) best = value;
      }
      const dot = current.indexOf('.');
      if (dot < 0) break;
      current = current.substring(dot + 1);
      first = false;
    }
    const firstDot = host.indexOf('.');
    if (firstDot > 0) {
      const parent = host.substring(firstDot + 1);
      if (has(table.oneLevel, parent)) {
        value = table.oneLevel[parent] as number;
        if (value < best) best = value;
      }
    } else if (host.indexOf(':') < 0 && table.plainHost < best) {
      best = table.plainHost;
    }

    for (i = 0; i < table.keywords.length; i++) {
      const keyword = table.keywords[i] as [string, number];
      if (keyword[1] >= best) break;
      if (host.indexOf(keyword[0]) >= 0) {
        best = keyword[1];
        break;
      }
    }

    if (table.regexRules.length) {
      const compiled = regexes(table);
      for (i = 0; i < table.regexRules.length; i++) {
        const regexRule = table.regexRules[i] as [number, number];
        if (regexRule[1] >= best) break;
        if ((compiled[regexRule[0]] as RegExp).test(host)) {
          best = regexRule[1];
          break;
        }
      }
    }

    const ctx: MatchContext = { host: host, url: url, port: -1, ip4: -1, ip6: null, ipDone: false };
    for (i = 0; i < table.ports.length; i++) {
      const range = table.ports[i] as [number, number, number];
      if (range[2] >= best) break;
      if (ctx.port < 0) ctx.port = portOf(url);
      if (ctx.port >= range[0] && ctx.port <= range[1]) {
        best = range[2];
        break;
      }
    }

    for (i = 0; i < table.logic.length; i++) {
      const logic = table.logic[i] as [number, LogicNode];
      if (logic[0] >= best) break;
      if (evalNode(table, logic[1], ctx)) {
        best = logic[0];
        break;
      }
    }

    if (table.ipv4.start.length || table.ipv6.start.length) {
      hostIps(table, ctx, table.resolveFrom < best);
      if (ctx.ip4 >= 0) {
        value = findSegment(table.ipv4, ctx.ip4);
        if (value < best) best = value;
      } else if (ctx.ip6 !== null) {
        value = findSegment(table.ipv6, ctx.ip6);
        if (value < best) best = value;
      }
    }

    return best < table.ruleCount ? best : -1;
  }

  function isBypassed(table: RoutingTable, rawHost: string): boolean {
    const bypass = table.bypass;
    const host = normalizeHost(rawHost);
    if (has(bypass.exact, host)) return true;
    if (bypass.plainHost && host.indexOf('.') < 0 && host.indexOf(':') < 0) return true;
    let current = host;
    for (;;) {
      if (has(bypass.suffix, current)) return true;
      const dot = current.indexOf('.');
      if (dot < 0) break;
      current = current.substring(dot + 1);
    }
    const ip4 = parseIPv4(host);
    if (ip4 >= 0) return findSegment(bypass.ipv4, ip4) < NONE;
    const ip6 = parseIPv6(host);
    return ip6 !== null && findSegment(bypass.ipv6, ip6) < NONE;
  }

  /** Hash the approximate registrable domain (eTLD+1) to keep each site on one proxy. */
  function balanceKey(host: string): string {
    if (parseIPv4(host) >= 0 || host.indexOf(':') >= 0) return host;
    const labels = host.split('.');
    if (labels.length <= 2) return host;
    const tld = labels[labels.length - 1] as string;
    const sld = labels[labels.length - 2] as string;
    if (tld.length === 2 && /^(com|net|org|gov|edu|co|ac|or|ne|go)$/.test(sld)) {
      return labels.slice(-3).join('.');
    }
    return labels.slice(-2).join('.');
  }

  function hash(text: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h;
  }

  function resolveTarget(table: RoutingTable, target: number, rawHost: string): string {
    if (target >= 0) return table.outbounds[target] as string;
    const members = table.loadBalance[-target - 1] as number[];
    const host = normalizeHost(rawHost);
    return table.outbounds[members[hash(balanceKey(host)) % members.length] as number] as string;
  }

  function route(table: RoutingTable, url: string, rawHost: string): string {
    if (url.substring(0, 7).toLowerCase() === 'http://') {
      const at = url.indexOf('__ph_probe=');
      if (at > 0) {
        const token = url.substring(at + 11).split('&')[0] as string;
        if (has(table.probe, token)) return table.outbounds[table.probe[token] as number] as string;
      }
    }
    if (isBypassed(table, rawHost)) return 'DIRECT';
    if (table.mode === 'direct') return 'DIRECT';
    if (table.mode === 'global') return resolveTarget(table, table.globalTarget, rawHost);
    const rule = matchRule(table, url, rawHost);
    return resolveTarget(
      table,
      rule < 0 ? table.fallbackTarget : (table.targets[rule] as number),
      rawHost,
    );
  }

  return {
    matchRule: matchRule,
    route: route,
    isBypassed: isBypassed,
    resolveTarget: resolveTarget,
  };
}
