/**
 * Convert a backup of SwitchyOmega or ZeroOmega (JSON, schema version 2) to mihomo configurations.
 *
 * Their switch profiles choose an outbound per host, like mihomo rules, so each one becomes a
 * configuration. Some conditions depend on the full address or the time of day and have no
 * counterpart. The result reports them and keeps them as comments in their original place. Hosts
 * that would lose their outbound are blocked instead of connecting directly.
 */
import { Document, isScalar, isSeq } from 'yaml';
import { BUILTIN_OUTBOUNDS } from '../capability/registry.ts';
import { DiagnosticBag, type Diagnostic, type Result } from '../diagnostics.ts';
import { coreMessage } from '../i18n/messages.ts';
import type { ProxyBase, ProxyGroup } from '../model/types.ts';
import { isHostname } from '../util/domain.ts';
import { parseCidr } from '../util/ip.ts';
import { goRegexToJs } from '../util/regex.ts';
import { asString, decodeBase64Text, stripBom } from '../util/text.ts';
import { isPlainObject } from './yaml.ts';

export interface ConvertedProfile {
  /** Name of the switch profile, or an empty string for a backup that only lists proxies. */
  name: string;
  /** Clash YAML with comments for everything that was left out. */
  text: string;
}

type Raw = Record<string, unknown>;

interface SwitchRule {
  condition: Raw;
  target: string;
  note?: string;
}

/** Matching rules without their target, where one match is enough. */
type Match = string[] | 'all';

/** Guard against nested profiles that multiply. A list with this many rules is still usable. */
const MAX_RULES = 50_000;

/** ProxyHelper always connects to these directly. */
const LOCAL = new Set(['<local>', 'localhost', '127.0.0.1', '127.0.0.1/8', '127.0.0.0/8', '::1']);

const SWITCHING = /^(Switch|(Switchy|AutoProxy)?RuleList)Profile$/;

/** Accepted short names of the conditions in text lists. An empty name means HostWildcard. */
const SHORT_NAMES: Record<string, string> = {
  HostWildcardCondition: ' H W HW WILD WILDCARD HOST HOSTW HWILD HWILDCARD HOSTWILD HOSTWILDCARD ',
  HostRegexCondition: ' R HR REGEX HOSTR HREGEX HOSTREGEX ',
  UrlWildcardCondition: ' U UW URL URLW UWILD UWILDCARD URLWILD URLWILDCARD ',
  UrlRegexCondition: ' UR UREGEX URLR URLREGEX ',
  KeywordCondition: ' K KW KEYWORD ',
  IpCondition: ' IP ',
  HostLevelsCondition: ' LV LEVEL LEVELS HL HLV HLEVEL HLEVELS HOSTL HOSTLV HOSTLEVEL HOSTLEVELS ',
  FalseCondition: ' FALSE DISABLED ',
  TrueCondition: ' TRUE ',
};

const objects = (value: unknown): Raw[] =>
  Array.isArray(value) ? value.filter(isPlainObject) : [];
const typeOf = (profile: Raw | undefined) => asString(profile?.profileType);
const isAddress = (rule: string) => rule.startsWith('IP-CIDR');
/** Without no-resolve, an address rule could look up every host. The originals never do. */
const asChild = (rule: string) => `(${rule}${isAddress(rule) ? ',no-resolve' : ''})`;
const withTarget = (rule: string, target: string) =>
  `${rule},${target}${isAddress(rule) ? ',no-resolve' : ''}`;
const both = (rules: readonly string[]) =>
  rules.length === 1 ? rules[0]! : `AND,(${rules.map(asChild).join(',')})`;
const either = (rules: readonly string[]) =>
  rules.length === 1 ? rules[0]! : `OR,(${rules.map(asChild).join(',')})`;

/** Match a whole host against a pattern in which * and ? cover any characters, including dots. */
function hostGlob(pattern: string): Match | null {
  const host = pattern.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^\*+$/.test(host)) return 'all';
  const cidr = host.includes('/') ? null : parseCidr(host);
  if (cidr) return [cidr.v === 4 ? `IP-CIDR,${host}/32` : `IP-CIDR6,${host}/128`];
  // Domain rules never see addresses, so 192.168.* has to become a range.
  const prefix = /^((?:\d{1,3}\.){1,3})\*(?:\.\*)*$/.exec(host)?.[1]?.split('.').slice(0, -1);
  if (prefix) {
    const range = `${[...prefix, 0, 0, 0].slice(0, 4).join('.')}/${prefix.length * 8}`;
    return parseCidr(range) ? [`IP-CIDR,${range}`] : null;
  }
  const keyword = /^\*+([\w.-]+)\*+$/.exec(host)?.[1];
  if (keyword) return [`DOMAIN-KEYWORD,${keyword}`];
  if (isHostname(host)) return [`DOMAIN,${host}`];
  return /^[\w.*?-]+$/.test(host) ? [`DOMAIN-WILDCARD,${host}`] : null;
}

/** Here *.example.com and .example.com include example.com itself, while **.example.com does not. */
function hostWildcard(pattern: string): Match | null {
  if (pattern.startsWith('.')) return hostWildcard(`*${pattern}`);
  if (pattern.startsWith('**.')) return hostGlob(pattern.slice(1));
  if (!pattern.startsWith('*.')) return hostGlob(pattern);
  const parent = hostGlob(pattern.slice(2));
  if (parent === null || parent === 'all') return parent;
  if (parent[0]!.startsWith('DOMAIN,')) return [parent[0]!.replace('DOMAIN,', 'DOMAIN-SUFFIX,')];
  const children = hostGlob(pattern);
  return children === null || children === 'all' ? children : [...parent, ...children];
}

/** Rules see the host and port only, so accept patterns that leave the path open. */
function urlWildcard(pattern: string): Match | null {
  const parts = /^(?:(\*|http\*|https?|wss?):\/\/|(?=\*))([^/:]+)(?::(\d+))?(\/\*)?$/i.exec(
    pattern,
  );
  if (!parts) return null;
  const [, scheme = '', host = '', explicit, path] = parts;
  if (!path && (explicit || !host.endsWith('*'))) return null;
  const hosts = hostGlob(host);
  const port = explicit ?? { http: '80', ws: '80', https: '443', wss: '443' }[scheme.toLowerCase()];
  if (!hosts || !port) return hosts;
  const condition = `DST-PORT,${port}`;
  return hosts === 'all' ? [condition] : hosts.map((rule) => both([rule, condition]));
}

function alternatives(pattern: string, convert: (pattern: string) => Match | null): Match | null {
  const result: string[] = [];
  for (const part of pattern.split('|')) {
    if (!part.trim()) continue;
    const match = convert(part.trim());
    if (match === null || match === 'all') return match;
    result.push(...match);
  }
  return result;
}

/** Count the dots in a host. Spell out the repetitions, because nested quantifiers can be slow. */
function hostLevels(min: number, max: number): Match | null {
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max > 20) return null;
  if (min > max) return [];
  const label = '\\.[^.]+';
  return [`DOMAIN-REGEX,^[^.]+${label.repeat(min)}${`(${label})?`.repeat(max - min)}$`];
}

/** Nested rules end at the matching parenthesis, even if a regular expression contains some. */
function isBalanced(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth++;
    else if (char === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/** Return null for a condition that rules cannot express, and an empty list if it never applies. */
function convertCondition(condition: Raw): Match | null {
  const pattern = asString(condition.pattern).trim();
  switch (condition.conditionType) {
    case 'TrueCondition':
      return 'all';
    case 'FalseCondition':
      return [];
    case 'HostWildcardCondition':
      return alternatives(pattern, hostWildcard);
    case 'UrlWildcardCondition':
      return alternatives(pattern, urlWildcard);
    case 'HostRegexCondition': {
      const valid = pattern && !/[\r\n]/.test(pattern) && isBalanced(pattern);
      return valid && goRegexToJs(pattern).ok ? [`DOMAIN-REGEX,${pattern}`] : null;
    }
    case 'KeywordCondition':
      // The originals apply keywords to unencrypted addresses only.
      return /^[\w.-]+$/.test(pattern)
        ? [both([`DOMAIN-KEYWORD,${pattern.toLowerCase()}`, 'DST-PORT,80'])]
        : null;
    case 'IpCondition': {
      const range = `${asString(condition.ip).replace(/^\[|\]$/g, '')}/${asString(condition.prefixLength)}`;
      const cidr = parseCidr(range);
      return cidr ? [`${cidr.v === 4 ? 'IP-CIDR' : 'IP-CIDR6'},${range}`] : null;
    }
    case 'HostLevelsCondition':
      return hostLevels(Number(condition.minValue), Number(condition.maxValue));
    default:
      return null;
  }
}

/** Describe a condition for people who know it from the original extension. */
function describe(condition: Raw): string {
  const { conditionType, pattern, ...rest } = condition;
  const type = asString(conditionType).replace(/Condition$/, '');
  const value =
    pattern === undefined ? Object.values(rest).map(asString).join('–') : asString(pattern);
  const text = `${type} ${value}`.trim();
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

/** Parse one line of a text list such as "*.example.com" or "UrlRegex: ^http://example". */
function parseListCondition(line: string): Raw {
  const [, name = '', rest = line] = /^([A-Za-z]*):(?:\s+(.*))?$/.exec(line) ?? [];
  const short = name.toUpperCase();
  const type = !short
    ? 'HostWildcardCondition'
    : Object.keys(SHORT_NAMES).find(
        (key) => key.toUpperCase() === short || SHORT_NAMES[key]!.includes(` ${short} `),
      );
  if (type === 'IpCondition') {
    const [ip = '', prefixLength = ''] = rest.split('/');
    return { conditionType: type, ip, prefixLength };
  }
  if (type === 'HostLevelsCondition') {
    const [minValue, maxValue] = rest.split('~');
    return { conditionType: type, minValue, maxValue };
  }
  return { conditionType: type ?? name, pattern: rest };
}

/** Rule lists contain either SwitchyOmega conditions or AutoProxy filters such as the GFW list. */
function parseRuleList(profile: Raw): SwitchRule[] {
  const matched = asString(profile.matchProfileName);
  const fallback = asString(profile.defaultProfileName);
  const text = asString(profile.ruleList).trim();
  const encoded = text.startsWith('W0F1dG9Qcm94'); // [AutoProxy
  const decoded = encoded ? (decodeBase64Text(text) ?? '') : text;
  const lines = decoded.split(/[\r\n]+/).map((line) => line.trim());
  const rules: SwitchRule[] = [];
  const isSwitchy =
    decoded.startsWith('[SwitchyOmega') ||
    (!decoded.startsWith('[AutoProxy') &&
      /^Switchy/.test(asString(profile.format) || typeOf(profile)));

  if (!isSwitchy) {
    const exceptions: SwitchRule[] = [];
    for (const line of lines) {
      if (!line || /^[![]/.test(line)) continue;
      const excluded = line.startsWith('@@');
      const filter = excluded ? line.slice(2) : line;
      const [conditionType, pattern] = filter.startsWith('/')
        ? ['UrlRegexCondition', filter.replace(/^\/|\/$/g, '')]
        : filter.startsWith('||')
          ? ['HostWildcardCondition', `*.${filter.slice(2).replace(/\/$/, '')}`]
          : filter.startsWith('|')
            ? ['UrlWildcardCondition', `${filter.slice(1)}*`]
            : filter.includes('*')
              ? ['UrlWildcardCondition', `http://*${filter}*`]
              : ['KeywordCondition', filter];
      (excluded ? exceptions : rules).push({
        condition: { conditionType, pattern },
        target: excluded ? fallback : matched,
      });
    }
    return [...exceptions, ...rules];
  }

  // The format of Proxy Switchy! predates SwitchyOmega. Report its rules instead of guessing.
  if (!decoded.startsWith('[SwitchyOmega') && lines.some((line) => line.startsWith('#')))
    return lines
      .filter((line) => line && !/^[#[;]/.test(line))
      .map((pattern) => ({ condition: { conditionType: 'Switchy', pattern }, target: matched }));

  const withResult = lines.some((line) => /^@with\s+results?$/i.test(line));
  for (const line of lines) {
    if (!line || /^[[;@]/.test(line)) continue;
    const excluded = line.startsWith('!');
    const end = withResult && !excluded ? line.lastIndexOf(' +') : -1;
    if (withResult && !excluded && end < 0) continue;
    rules.push({
      condition: parseListCondition((end < 0 ? line : line.slice(0, end)).replace(/^!/, '').trim()),
      target: excluded ? '' : end < 0 ? matched : line.slice(end + 2).trim(),
    });
  }
  // A list with results names its own default in a final rule for every host.
  const last = rules.filter((rule) => rule.condition.pattern === '*').at(-1)?.target;
  for (const rule of rules) rule.target ||= (withResult && last) || fallback;
  return rules;
}

/** Return null if the text is not a backup, so that the caller can try other formats. */
export function parseSwitchyBackup(text: string): Result<ConvertedProfile[]> | null {
  const trimmed = stripBom(text).trim();
  if (!trimmed.startsWith('{')) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!isPlainObject(raw) || !('schemaVersion' in raw)) return null;
  const profiles = new Map<string, Raw>();
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith('+') && isPlainObject(value) && typeof value.profileType === 'string')
      profiles.set(key.slice(1), value);
  }
  if (!profiles.size) return null;

  const bag = new DiagnosticBag();
  const converted = new Converter(profiles, bag).convert(asString(raw['-startupProfileName']));
  // Several switch profiles can share a rule list or proxy with the same problem.
  const seen = new Set<string>();
  const diagnostics = bag.items.filter(
    (item: Diagnostic) => !seen.has(item.message) && seen.add(item.message),
  );
  return { value: bag.hasErrors ? [] : converted, diagnostics };
}

/** Stops the conversion of a backup that cannot produce a correct result. */
class ConversionError extends Error {}

class Converter {
  private readonly names = new Map<string, string>();
  private readonly used = new Set<string>();
  private readonly proxies: ProxyBase[] = [];
  /** Profiles with a proxy that works in mihomo. */
  readonly fixed = new Set<string>();
  private selector: string | undefined;
  /** Profiles that a configuration mentions. */
  private readonly followed = new Set<string>();

  private readonly profiles: ReadonlyMap<string, Raw>;
  private readonly bag: DiagnosticBag;

  constructor(profiles: ReadonlyMap<string, Raw>, bag: DiagnosticBag) {
    this.profiles = profiles;
    this.bag = bag;
  }

  convert(startup: string): ConvertedProfile[] {
    for (const [name, profile] of this.profiles)
      if (profile.profileType === 'FixedProfile') this.addProxies(name, profile);

    const switching = [...this.profiles].filter(([, profile]) => SWITCHING.test(typeOf(profile)));
    const nested = new Set(switching.flatMap(([, profile]) => this.targetsOf(profile)));
    const roots = switching.map(([name]) => name).filter((name) => !nested.has(name));
    if (!roots.length) roots.push(...switching.map(([name]) => name));
    roots.sort((a, b) => Number(b === startup) - Number(a === startup));

    if (!roots.length && !this.proxies.length) {
      this.bag.error('switchy.empty', coreMessage('The backup contains no proxies or rules'));
      return [];
    }
    try {
      const result = roots.length
        ? roots.map((name) => ({ name, text: new Build(this, name).toYaml() }))
        : [{ name: '', text: new Build(this, null).toYaml() }];
      this.reportUnused();
      return result;
    } catch (error) {
      if (!(error instanceof ConversionError)) throw error;
      this.bag.error('switchy.failed', error.message);
      return [];
    }
  }

  get(name: string): Raw | undefined {
    this.followed.add(name);
    return this.profiles.get(name);
  }

  allProxies(): readonly ProxyBase[] {
    return this.proxies;
  }

  report(message: string): void {
    this.bag.warn('switchy.not-converted', message);
  }

  /** The group that offers all proxies in the popup. */
  selectorName(): string {
    this.selector ??= this.unique('PROXY');
    return this.selector;
  }

  /** Commas separate the parts of a rule, and mihomo reserves some names. */
  outbound(name: string): string {
    let result = this.names.get(name);
    if (result === undefined) {
      result = this.unique(name);
      this.names.set(name, result);
    }
    return result;
  }

  unique(name: string): string {
    const base = name.replace(/[,\s]+/g, ' ').trim() || 'Proxy';
    let result = base;
    for (let i = 2; this.used.has(result) || Object.hasOwn(BUILTIN_OUTBOUNDS, result); i++)
      result = `${base} ${i}`;
    this.used.add(result);
    return result;
  }

  /** Name the kind of a profile for a message, using the protocol for a proxy. */
  kindOf(profile: Raw | undefined): string {
    const type = typeOf(profile).replace(/Profile$/, '');
    if (type !== 'Fixed') return type || '?';
    const server = profile?.proxyForHttps ?? profile?.fallbackProxy ?? profile?.proxyForHttp;
    return isPlainObject(server) ? asString(server.scheme).toUpperCase() || '?' : '?';
  }

  private reportUnused(): void {
    for (const [name, profile] of this.profiles) {
      if (this.followed.has(name) || this.fixed.has(name)) continue;
      if (/^(Direct|System|Virtual)Profile$/.test(typeOf(profile))) continue;
      this.report(
        coreMessage(
          '“{0}” ({1}) cannot be converted and was left out.',
          name,
          this.kindOf(profile),
        ),
      );
    }
  }

  /** The profiles that a switch profile can choose, without looking into them. */
  private targetsOf(profile: Raw): string[] {
    const targets = new Set([profile.defaultProfileName, profile.matchProfileName].map(asString));
    for (const rule of this.rulesOf(profile)) targets.add(rule.target);
    // A set also visits the entries added on the way, and each one only once.
    for (const name of targets) {
      const target = this.profiles.get(name);
      if (typeOf(target) === 'VirtualProfile') targets.add(asString(target?.defaultProfileName));
    }
    return [...targets];
  }

  rulesOf(profile: Raw): SwitchRule[] {
    if (typeOf(profile) !== 'SwitchProfile') return parseRuleList(profile);
    return objects(profile.rules).map((rule) => ({
      condition: isPlainObject(rule.condition) ? rule.condition : {},
      target: asString(rule.profileName),
      ...(rule.note ? { note: asString(rule.note) } : {}),
    }));
  }

  private addProxies(name: string, profile: Raw): void {
    // Nearly all sites use HTTPS, so its server is the main one if protocols differ.
    const keys = ['proxyForHttps', 'fallbackProxy', 'proxyForHttp'].filter((key) =>
      isPlainObject(profile[key]),
    );
    const servers = keys.map((key) => this.toProxy(profile[key] as Raw, profile.auth, key));
    const main = servers[0];
    if (!main) return;
    this.fixed.add(name);
    this.proxies.push({ name: this.outbound(name), ...main });

    const known = new Set([JSON.stringify(main)]);
    let differs = false;
    for (const server of servers.slice(1)) {
      if (known.has(JSON.stringify(server))) continue;
      differs = true;
      known.add(JSON.stringify(server));
      if (server) this.proxies.push({ name: this.unique(name), ...server });
    }
    if (differs)
      this.report(
        coreMessage(
          'Proxy “{0}” uses other servers for some protocols. The rules use only the one for HTTPS sites.',
          name,
        ),
      );
  }

  private toProxy(
    server: Raw,
    auth: unknown,
    key: string,
  ): { type: string; [key: string]: unknown } | null {
    const scheme = asString(server.scheme);
    const host = asString(server.host)
      .trim()
      .replace(/^\[|\]$/g, '');
    const port = Number(server.port);
    if (!['http', 'https', 'socks5'].includes(scheme) || !host) return null;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    const logins = isPlainObject(auth) ? auth : {};
    const login = logins[key] ?? logins.all;
    return {
      type: scheme === 'socks5' ? 'socks5' : 'http',
      server: host,
      port,
      ...(scheme === 'https' ? { tls: true } : {}),
      ...(isPlainObject(login) && login.username
        ? { username: asString(login.username), password: asString(login.password) }
        : {}),
    };
  }
}

/** One configuration, made from a switch profile or from the proxies alone. */
class Build {
  private readonly rules: Array<{ conditions: string[]; target: string; comment?: string }> = [];
  private readonly comments: string[] = [];
  private readonly groups = new Map<string, ProxyGroup>();
  /** Groups for profiles without a proxy of their own. */
  private readonly blocked = new Set<string>();
  /** Fixed profiles that rules can choose. Their bypass lists apply to this configuration. */
  private readonly reachable: Set<string> = new Set();

  private readonly source: Converter;

  constructor(source: Converter, root: string | null) {
    this.source = source;
    if (root !== null) {
      this.follow(root, [], []);
      return;
    }
    this.add([], source.allProxies()[0]!.name);
    this.reachable = new Set(source.fixed);
  }

  /**
   * Find the outbound that users mean by "the proxy": the default route or the one most rules use.
   * The popup shows it, and the site switch for "always proxy" uses it.
   */
  private mainOutbound(): string | undefined {
    const uses = new Map<string, number>();
    for (const { target } of this.rules) {
      if (target !== 'DIRECT' && !this.blocked.has(target))
        uses.set(target, (uses.get(target) ?? 0) + 1);
    }
    const last = this.rules.at(-1)?.target ?? '';
    if (uses.has(last)) return last;
    const [first] = [...uses].sort((a, b) => b[1] - a[1]);
    return first?.[0] ?? this.source.allProxies()[0]?.name;
  }

  toYaml(): string {
    const bypass = this.bypass();
    const main = this.mainOutbound();
    const groups = [...this.groups.values()];
    // Let users switch the main proxy in the popup, as they would switch the profile before.
    const selector = main && !this.groups.has(main) ? this.source.selectorName() : undefined;
    if (main && selector) {
      const others = this.source.allProxies().map((proxy) => proxy.name);
      groups.unshift({
        name: selector,
        type: 'select',
        proxies: [...new Set([main, ...others, 'DIRECT'])],
      });
    }
    const primary = selector ?? main;
    const doc = new Document(
      {
        proxies: this.source.allProxies(),
        ...(groups.length ? { 'proxy-groups': groups } : {}),
        rules: this.rules.map(({ conditions, target }) => {
          const outbound = selector && target === main ? selector : target;
          return conditions.length ? withTarget(both(conditions), outbound) : `MATCH,${outbound}`;
        }),
        ...(primary || bypass.length
          ? {
              'x-proxyhelper': {
                ...(primary ? { 'primary-group': primary } : {}),
                ...(bypass.length ? { bypass } : {}),
              },
            }
          : {}),
      },
      { aliasDuplicateObjects: false },
    );
    doc.commentBefore = ' Converted from a SwitchyOmega or ZeroOmega backup.';
    const rules = doc.get('rules');
    if (isSeq(rules)) {
      rules.items.forEach((item, index) => {
        const comment = this.rules[index]?.comment;
        if (comment && isScalar(item)) item.commentBefore = comment;
      });
    }
    return doc.toString({ lineWidth: 0 });
  }

  /** Add the rules of a profile that apply once all the given conditions match. */
  private follow(name: string, conditions: readonly string[], parents: readonly string[]): void {
    const profile = this.source.get(name);
    const type = typeOf(profile);
    const next = asString(profile?.defaultProfileName);
    // A virtual profile is a name for another one. If that one switches, use its rules directly.
    const isAlias =
      type === 'VirtualProfile' &&
      /^(Switch|Virtual|.*RuleList)Profile$/.test(typeOf(this.source.get(next)));
    if (!profile || !(isAlias || SWITCHING.test(type))) {
      this.add(conditions, this.terminal(name));
      return;
    }
    if (parents.includes(name))
      throw new ConversionError(coreMessage('Profile “{0}” in the backup refers to itself', name));
    const stack = [...parents, name];
    if (isAlias) {
      this.follow(next, conditions, stack);
      return;
    }
    const isList = type !== 'SwitchProfile';
    const label = name.replace(/^__ruleListOf_/, '');

    if (isList && /gfwlist/i.test(asString(profile.sourceUrl))) {
      this.comments.push(
        `The list ${asString(profile.sourceUrl)} as a category that updates itself.`,
      );
      this.follow(asString(profile.matchProfileName), [...conditions, 'GEOSITE,gfw'], stack);
      this.follow(next, conditions, stack);
      return;
    }

    const rules = this.source.rulesOf(profile);
    if (isList) this.comments.push(`Rule list ${label} ${asString(profile.sourceUrl)}`.trim());
    let skipped = 0;
    let complete = false;
    for (const { condition, target, note } of rules) {
      const match = convertCondition(condition);
      if (match === null) {
        skipped++;
        this.comments.push(`Not converted: ${describe(condition)} → ${target}`);
        if (!isList)
          this.source.report(
            coreMessage(
              'Rule “{0}” for “{1}” was left out. Rules can only match hosts, addresses and ports.',
              describe(condition),
              target,
            ),
          );
        continue;
      }
      if (!match.length) {
        this.comments.push(`Disabled: ${describe(condition)}`);
        continue;
      }
      if (note) this.comments.push(note);
      if (match === 'all') {
        this.follow(target, conditions, stack);
        complete = true;
        break;
      }
      // Separate rules are easier to read and faster than one with alternatives.
      const nested = /^(Switch|Virtual|.*RuleList)Profile$/.test(typeOf(this.source.get(target)));
      for (const rule of nested ? [either(match)] : match)
        this.follow(target, [...conditions, rule], stack);
    }
    if (isList && !rules.length)
      this.source.report(
        coreMessage(
          'Rule list “{0}” is empty in the backup, so all sites take its default route. Add its address as a rule provider instead.',
          label,
        ),
      );
    else if (isList && skipped)
      this.source.report(
        coreMessage(
          '{0} of {1} rules in list “{2}” were left out. Rules can only match hosts, addresses and ports.',
          skipped,
          rules.length,
          label,
        ),
      );
    if (!complete) this.follow(next, conditions, stack);
  }

  private add(conditions: readonly string[], target: string): void {
    if (this.rules.length >= MAX_RULES)
      throw new ConversionError(coreMessage('The backup produces more than {0} rules', MAX_RULES));
    const comment = this.comments.splice(0).map((line) => ` ${line.replace(/\s+/g, ' ')}`);
    this.rules.push({
      conditions: [...conditions],
      target,
      ...(comment.length ? { comment: comment.join('\n') } : {}),
    });
  }

  /** Name the outbound for a profile that does not switch. */
  private terminal(name: string): string {
    if (name === 'direct') return 'DIRECT';
    const outbound = this.source.outbound(name);
    if (this.source.fixed.has(name)) {
      this.reachable.add(name);
      return outbound;
    }
    if (this.groups.has(outbound)) return outbound;

    const profile = this.source.get(name);
    // Users can swap the target of a virtual profile, like the selection of a group.
    const current =
      typeOf(profile) === 'VirtualProfile' ? asString(profile?.defaultProfileName) : '';
    let first = 'REJECT';
    if (current === 'direct') first = 'DIRECT';
    else if (this.source.fixed.has(current)) first = this.terminal(current);
    else {
      this.blocked.add(outbound);
      this.source.report(
        coreMessage(
          '“{0}” ({1}) cannot be converted. Its sites stay blocked until you choose an exit for this group in the popup.',
          name,
          this.source.kindOf(profile),
        ),
      );
    }
    const proxies = this.source.allProxies().map((proxy) => proxy.name);
    this.groups.set(outbound, {
      name: outbound,
      type: 'select',
      proxies: [...new Set([first, ...proxies, 'DIRECT'])],
    });
    return outbound;
  }

  /**
   * A configuration has one bypass list, while each proxy of the backup has its own. Use the entries
   * that all reachable proxies share, so that no host connects directly against the user's wish.
   */
  private bypass(): string[] {
    const lists = [...this.reachable].map((name) => ({
      name,
      patterns: objects(this.source.get(name)?.bypassList).map((item) =>
        asString(item.pattern).trim(),
      ),
    }));
    const shared = new Set<string>();
    for (const { name, patterns } of lists) {
      for (const pattern of patterns) {
        const entry = pattern.toLowerCase().replace(/^\[|\]$/g, '');
        if (!entry || LOCAL.has(entry)) continue;
        const value = bypassEntry(entry);
        if (value && lists.every((list) => list.patterns.includes(pattern))) shared.add(value);
        else
          this.source.report(
            coreMessage(
              'Direct connections to “{0}” in proxy “{1}” were left out. The bypass list applies to all proxies and takes hosts and addresses only.',
              pattern,
              name,
            ),
          );
      }
    }
    return [...shared];
  }
}

function bypassEntry(pattern: string): string | null {
  if (parseCidr(pattern)) return pattern;
  const suffix = /^\*?\.(.+)$/.exec(pattern)?.[1];
  if (suffix) return isHostname(suffix) ? `*.${suffix}` : null;
  const match = hostGlob(pattern);
  if (!match || match === 'all') return null;
  const [type, value = ''] = match[0]!.split(',');
  return type === 'DOMAIN' || type!.startsWith('IP-CIDR') ? value : null;
}
