/**
 * The registry defines browser support for each mihomo feature (ARCHITECTURE §4.4).
 * The compiler, UI, diagnostics and generated matrix in docs/COMPAT.md all use these entries.
 */
import { coreMessage, localizedNote } from '../i18n/messages.ts';
import type { Platform, ProxyBase } from '../model/types.ts';

/**
 * - full means fully supported.
 * - partial means supported with the restrictions in the note.
 * - ignored fields survive import and export but have no effect at runtime.
 * - unsupported entries remain visible but disabled.
 * - planned features are on the roadmap.
 */
export type SupportLevel = 'full' | 'partial' | 'ignored' | 'unsupported' | 'planned';

export interface Capability {
  level: SupportLevel;
  note?: string;
  /** Overrides for platforms that differ from the default. */
  platforms?: Partial<Record<Platform, { level: SupportLevel; note?: string }>>;
}

const CUSTOM_PROTOCOL =
  'Requires a custom protocol unavailable to browser extensions (COMPAT §1.2).';

export const PROXY_TYPES: Record<string, Capability> = {
  http: {
    level: 'full',
    note: 'With `tls: true`, the browser uses an HTTPS proxy. Its certificate must be trusted and validation cannot be disabled.',
  },
  socks5: {
    level: 'partial',
    note: 'No support for `tls`.',
    platforms: {
      chromium: {
        level: 'partial',
        note: 'The SOCKS5 handshake offers only unauthenticated access (S5). DNS runs on the proxy. TLS is unavailable.',
      },
      firefox: {
        level: 'partial',
        note: 'Supports username/password authentication and remote DNS without TLS.',
      },
    },
  },
  direct: { level: 'full', note: 'Equivalent to DIRECT.' },
  dns: { level: 'unsupported', note: 'Reserved for the mihomo core.' },
  rematch: { level: 'unsupported', note: 'Reserved for the mihomo core.' },
  ...Object.fromEntries(
    [
      'ss',
      'ssr',
      'vmess',
      'vless',
      'trojan',
      'hysteria',
      'hysteria2',
      'tuic',
      'wireguard',
      'snell',
      'mieru',
      'anytls',
      'ssh',
      'sudoku',
      'masque',
      'openvpn',
      'tailscale',
      'zerotier',
      'easytier',
      'trusttunnel',
      'shadowquic',
    ].map((type) => [type, { level: 'unsupported', note: CUSTOM_PROTOCOL } satisfies Capability]),
  ),
};

export const PROXY_FIELDS: Record<string, Capability> = {
  name: { level: 'full' },
  type: { level: 'full' },
  server: { level: 'full', note: 'Adds square brackets around IPv6 addresses on output.' },
  port: { level: 'full' },
  username: {
    level: 'partial',
    note: 'HTTP and HTTPS proxies must send a 407 challenge before the browser sends credentials.',
    platforms: {
      firefox: {
        level: 'full',
        note: 'Sends credentials when connecting to HTTP, HTTPS and SOCKS5 proxies (ADR-023).',
      },
    },
  },
  password: {
    level: 'partial',
    note: 'HTTP and HTTPS proxies must send a 407 challenge before the browser sends credentials.',
    platforms: {
      firefox: {
        level: 'full',
        note: 'Sends credentials when connecting to HTTP, HTTPS and SOCKS5 proxies (ADR-023).',
      },
    },
  },
  tls: { level: 'full', note: 'Applies only to HTTP proxies.' },
  'skip-cert-verify': { level: 'ignored', note: 'The browser validates the proxy certificate.' },
  'name-cert-verify': { level: 'ignored', note: 'The browser validates the proxy certificate.' },
  sni: { level: 'ignored', note: 'The browser validates the proxy certificate.' },
  fingerprint: { level: 'ignored', note: 'The browser validates the proxy certificate.' },
  headers: { level: 'ignored', note: 'The extension cannot add custom CONNECT headers.' },
  udp: { level: 'ignored' },
  'ip-version': { level: 'ignored' },
  tfo: { level: 'ignored' },
  mptcp: { level: 'ignored' },
  'interface-name': { level: 'ignored' },
  'routing-mark': { level: 'ignored' },
  smux: { level: 'ignored' },
  'dialer-proxy': { level: 'unsupported', note: 'Browsers cannot chain proxies.' },
};

export const GROUP_TYPES: Record<string, Capability> = {
  select: { level: 'full', note: 'Saves selections by profile and group name.' },
  'url-test': {
    level: 'full',
    note: 'Measures latency and returns an ordered failover list, allowing the browser to try the next fastest proxy.',
  },
  fallback: {
    level: 'full',
    note: 'Tries healthy proxies first and lets the browser fail over in order.',
  },
  'load-balance': {
    level: 'partial',
    note: 'Supports only consistent hashing by registrable domain. Stateless PAC falls back to this strategy for round-robin and sticky-sessions and reports the change.',
  },
  relay: { level: 'unsupported', note: 'Deprecated in mihomo. Browsers cannot chain proxies.' },
};

export const GROUP_FIELDS: Record<string, Capability> = {
  proxies: { level: 'full' },
  use: { level: 'full' },
  'include-all': { level: 'full' },
  'include-all-proxies': { level: 'full' },
  'include-all-providers': { level: 'full' },
  filter: {
    level: 'full',
    note: 'Translates Go regex syntax such as a leading `(?i)` to JavaScript. Separate multiple patterns with backticks.',
  },
  'exclude-filter': {
    level: 'full',
    note: 'Translates Go regex syntax such as a leading `(?i)` to JavaScript. Separate multiple patterns with backticks.',
  },
  'exclude-type': { level: 'full' },
  url: {
    level: 'partial',
    note: 'Probes require HTTP. HTTPS URLs switch to HTTP while keeping the host and path.',
    platforms: { firefox: { level: 'full', note: 'Both HTTP and HTTPS probe URLs work.' } },
  },
  interval: { level: 'full' },
  lazy: { level: 'full' },
  timeout: { level: 'full' },
  tolerance: { level: 'full' },
  'expected-status': {
    level: 'full',
    note: 'Uses mihomo syntax such as `200/302` and `400-503`. When omitted, `generate_204` URLs must return 204.',
  },
  'default-selected': { level: 'full' },
  'empty-fallback': {
    level: 'partial',
    note: 'Applies when filters remove every member. If the browser cannot use any member, the default is to block traffic (ADR-007).',
  },
  strategy: { level: 'partial', note: 'See load-balance.' },
  'max-failed-times': { level: 'planned' },
  hidden: { level: 'full', note: 'Affects only the UI.' },
  icon: { level: 'full', note: 'Affects only the UI.' },
  'disable-udp': { level: 'ignored' },
  'interface-name': { level: 'ignored' },
  'routing-mark': { level: 'ignored' },
  'hash-key': { level: 'ignored' },
};

export const BUILTIN_OUTBOUNDS: Record<string, Capability> = {
  DIRECT: { level: 'full' },
  REJECT: {
    level: 'full',
    note: 'Uses a PAC blackhole proxy (ADR-005). The browser shows a proxy connection error.',
  },
  'REJECT-DROP': { level: 'full', note: 'Same as REJECT.' },
  PASS: { level: 'full', note: 'Skips the current top-level rule.' },
  'PASS-RULE': { level: 'planned', note: 'Planned with SUB-RULE.' },
  COMPATIBLE: { level: 'full', note: 'Equivalent to DIRECT.' },
  GLOBAL: { level: 'full', note: 'Outbound for global mode.' },
};

export const RULE_TYPES: Record<string, Capability> = {
  DOMAIN: { level: 'full' },
  'DOMAIN-SUFFIX': { level: 'full' },
  'DOMAIN-KEYWORD': { level: 'full' },
  'DOMAIN-WILDCARD': { level: 'full', note: 'Only `*` and `?` act as wildcards.' },
  'DOMAIN-REGEX': {
    level: 'full',
    note: 'Translates Go regex to JavaScript and rejects patterns with known backtracking risks.',
  },
  GEOSITE: {
    level: 'full',
    note: 'Uses meta-rules-dat category lists such as `geosite/cn.list`. Support for `name@attribute` depends on list availability.',
  },
  'IP-CIDR': {
    level: 'full',
    note: 'Matches IP literals directly. Local DNS resolution is off by default (ADR-008).',
  },
  'IP-CIDR6': {
    level: 'full',
    note: 'Matches IP literals directly. Local DNS resolution is off by default (ADR-008).',
  },
  'IP-SUFFIX': { level: 'full' },
  'IP-ASN': { level: 'planned', note: 'Requires ASN data.' },
  GEOIP: {
    level: 'full',
    note: 'Uses category CIDR lists for regions such as `CN`. The extension includes `LAN` and `private`.',
  },
  'DST-PORT': { level: 'full', note: 'Uses mihomo port ranges such as `114-514/810-1919,65530`.' },
  NETWORK: {
    level: 'partial',
    note: 'Treats browser requests as TCP. `NETWORK,tcp` always matches and `NETWORK,udp` never matches.',
  },
  'RULE-SET': { level: 'full', note: 'See rule providers.' },
  AND: {
    level: 'full',
    note: 'An unsupported child condition prevents the entire rule from matching and produces a diagnostic.',
  },
  OR: {
    level: 'full',
    note: 'An unsupported child condition prevents the entire rule from matching and produces a diagnostic.',
  },
  NOT: {
    level: 'full',
    note: 'An unsupported child condition prevents the entire rule from matching and produces a diagnostic.',
  },
  'SUB-RULE': { level: 'planned' },
  MATCH: {
    level: 'full',
    note: 'Converts `FINAL` to `MATCH` when importing Surge or Shadowrocket rules.',
  },
  ...Object.fromEntries(
    [
      'SRC-GEOIP',
      'SRC-IP-ASN',
      'SRC-IP-CIDR',
      'SRC-IP-SUFFIX',
      'SRC-PORT',
      'IN-PORT',
      'IN-TYPE',
      'IN-USER',
      'IN-NAME',
      'REMATCH-NAME',
      'PROCESS-NAME',
      'PROCESS-NAME-WILDCARD',
      'PROCESS-NAME-REGEX',
      'PROCESS-PATH',
      'PROCESS-PATH-WILDCARD',
      'PROCESS-PATH-REGEX',
      'UID',
      'DSCP',
    ].map((type) => [
      type,
      {
        level: 'ignored',
        note: 'Browsers lack this information. The extension skips the rule and reports it.',
      } satisfies Capability,
    ]),
  ),
};

export const TOP_LEVEL_FIELDS: Record<string, Capability> = {
  mode: {
    level: 'full',
    note: 'Supports rule, global and direct modes. Turning the extension off restores system proxy settings.',
  },
  proxies: { level: 'full' },
  'proxy-groups': { level: 'full' },
  rules: { level: 'full' },
  'rule-providers': { level: 'full' },
  'proxy-providers': { level: 'full' },
  'sub-rules': { level: 'planned' },
  'global-ua': {
    level: 'partial',
    note: 'User-Agent for subscription and rule set downloads. Defaults to `clash.meta`.',
  },
  'x-proxyhelper': { level: 'full', note: 'Extension settings ignored by mihomo.' },
  'geox-url / geodata-mode / geo-auto-update': {
    level: 'ignored',
    note: 'GEOSITE and GEOIP use text lists from meta-rules-dat. Configure the base URL in `x-proxyhelper.geodata`.',
  },
  'port / mixed-port / allow-lan / dns / tun / sniffer / listeners / external-controller and related settings':
    {
      level: 'ignored',
      note: 'Core or system settings.',
    },
};

/** Optional rule parameters. */
export const RULE_PARAMS: Record<string, Capability> = {
  'no-resolve': { level: 'full' },
  src: { level: 'ignored', note: 'The browser does not expose the source address.' },
};

export const RULE_PROVIDER_FIELDS: Record<string, Capability> = {
  'type: http': { level: 'full', note: 'Refreshes at the configured `interval`.' },
  'type: inline': { level: 'full' },
  'type: file': {
    level: 'partial',
    note: 'Import a local file into extension storage. The extension cannot read arbitrary file paths.',
  },
  'behavior: domain / ipcidr / classical': {
    level: 'full',
    note: 'Skips unsupported classical rules and reports them.',
  },
  'format: yaml / text': { level: 'full' },
  'format: mrs': { level: 'full', note: 'Domain and address lists, as in mihomo.' },
  'url / interval / header / size-limit': { level: 'full' },
  proxy: {
    level: 'partial',
    note: 'Downloads follow current routing. Only eligible plain HTTP rule lists can retry through the primary group after a connection failure. See ADR-027.',
  },
  'path / path-in-bundle': { level: 'ignored' },
};

export const PROXY_PROVIDER_FIELDS: Record<string, Capability> = {
  'type: http / inline': { level: 'full' },
  'type: file': { level: 'partial', note: 'Import from a local file.' },
  'url / interval / header / size-limit': { level: 'full' },
  'filter / exclude-filter / exclude-type': { level: 'full' },
  override: {
    level: 'partial',
    note: 'Supports `additional-prefix`, `additional-suffix` and `proxy-name`. Transport settings are ignored. Support for `override-expr` is planned.',
  },
  'health-check': { level: 'full', note: 'Shares the probe implementation with proxy groups.' },
  'age-secret-key': {
    level: 'planned',
    note: 'The TypeScript age implementation typage could handle decryption.',
  },
  proxy: { level: 'partial', note: 'Downloads follow current routing.' },
};

export function capabilityFor(
  table: Record<string, Capability>,
  key: string,
  platform: Platform,
): Capability | undefined {
  const entry = table[key];
  if (!entry) return undefined;
  const override = entry.platforms?.[platform];
  return override ? { level: override.level, note: override.note ?? entry.note } : entry;
}

/** Outbound keywords returned by a PAC script. */
export type OutboundKind = 'PROXY' | 'HTTPS' | 'SOCKS5' | 'DIRECT';

export type ProxyUsability =
  | { usable: true; kind: OutboundKind; server: string; port: number }
  | { usable: false; reason: string };

/** Check whether a proxy works on a platform and choose its browser proxy type. */
export function proxyUsability(proxy: ProxyBase, platform: Platform): ProxyUsability {
  const type = String(proxy.type ?? '').toLowerCase();
  if (type === 'direct') return { usable: true, kind: 'DIRECT', server: '', port: 0 };
  if (type !== 'http' && type !== 'socks5') {
    const known = PROXY_TYPES[type];
    return {
      usable: false,
      reason: known
        ? coreMessage('{0} — {1}', type, localizedNote(known.note))
        : coreMessage('Unknown proxy type {0}', type || coreMessage('(empty)')),
    };
  }
  const server = typeof proxy.server === 'string' ? proxy.server.trim() : '';
  const port = Number(proxy.port);
  if (!server) return { usable: false, reason: coreMessage('Missing server address') };
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { usable: false, reason: coreMessage('Invalid port') };
  }
  if (type === 'http') {
    return { usable: true, kind: proxy.tls === true ? 'HTTPS' : 'PROXY', server, port };
  }
  if (proxy.tls === true)
    return { usable: false, reason: coreMessage('Browsers do not support SOCKS5 over TLS') };
  const hasAuth = Boolean(proxy.username) || Boolean(proxy.password);
  if (hasAuth && platform === 'chromium') {
    return {
      usable: false,
      reason: coreMessage('Chromium does not support SOCKS5 username and password authentication'),
    };
  }
  return { usable: true, kind: 'SOCKS5', server, port };
}
