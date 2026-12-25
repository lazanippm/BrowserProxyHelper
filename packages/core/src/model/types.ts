/**
 * The data model uses mihomo field names in kebab case (ADR-002).
 * Declare only fields the extension reads. Index signatures preserve unknown fields on round trips.
 */

export type Platform = 'chromium' | 'firefox';

/** Preserve all proxy types, including unknown types and those the browser cannot use. */
export interface ProxyBase {
  name: string;
  type: string;
  server?: string;
  port?: number;
  username?: string;
  password?: string;
  tls?: boolean;
  [key: string]: unknown;
}

export interface ProxyGroup {
  name: string;
  type: string;
  proxies?: string[];
  use?: string[];
  url?: string;
  interval?: number;
  lazy?: boolean;
  timeout?: number;
  tolerance?: number;
  'default-selected'?: string;
  'empty-fallback'?: string;
  filter?: string;
  'exclude-filter'?: string;
  'exclude-type'?: string;
  'include-all'?: boolean;
  'include-all-proxies'?: boolean;
  'include-all-providers'?: boolean;
  'expected-status'?: string | number;
  strategy?: string;
  hidden?: boolean;
  icon?: string;
  [key: string]: unknown;
}

export interface RuleProvider {
  type: string;
  behavior: string;
  format?: string;
  url?: string;
  path?: string;
  interval?: number;
  proxy?: string;
  header?: Record<string, string[] | string>;
  payload?: unknown[];
  'size-limit'?: number;
  [key: string]: unknown;
}

export interface ProxyProviderOverride {
  'additional-prefix'?: string;
  'additional-suffix'?: string;
  'proxy-name'?: Array<{ pattern: string; target: string }>;
  [key: string]: unknown;
}

export interface ProxyProvider {
  type: string;
  url?: string;
  path?: string;
  interval?: number;
  proxy?: string;
  header?: Record<string, string[] | string>;
  'health-check'?: {
    enable?: boolean;
    url?: string;
    interval?: number;
    timeout?: number;
    lazy?: boolean;
    'expected-status'?: string | number;
  };
  override?: ProxyProviderOverride;
  filter?: string;
  'exclude-filter'?: string;
  'exclude-type'?: string;
  payload?: ProxyBase[];
  'size-limit'?: number;
  [key: string]: unknown;
}

export interface IdentityBinding {
  /** Exact proxy or group name. */
  name?: string;
  /** Name pattern in Go regular expression syntax, including leading (?i). */
  match?: string;
  /** ISO 3166-1 region code providing default time zone and locales. */
  country?: string;
  /** IANA time zone such as America/New_York. Overrides the regional default. */
  timezone?: string;
  /** Comma-separated language tags in priority order, e.g. "en-US,en". Overrides the regional defaults. */
  locale?: string;
}

/** Extension settings under the top-level x-proxyhelper field, ignored by mihomo. */
export interface XProxyHelper {
  version?: number;
  'primary-group'?: string;
  'empty-group'?: 'reject' | 'direct';
  dns?: { 'local-resolve'?: boolean };
  bypass?: string[];
  geodata?: { 'base-url'?: string };
  identity?: { default?: 'auto' | 'off'; bindings?: IdentityBinding[] };
  webrtc?: { policy?: string; when?: 'proxied' | 'always' | 'never' };
  [key: string]: unknown;
}

export interface MihomoConfig {
  mode?: string;
  proxies?: ProxyBase[];
  'proxy-groups'?: ProxyGroup[];
  rules?: string[];
  'rule-providers'?: Record<string, RuleProvider>;
  'proxy-providers'?: Record<string, ProxyProvider>;
  'global-ua'?: string;
  'x-proxyhelper'?: XProxyHelper;
  [key: string]: unknown;
}

export type Mode = 'rule' | 'global' | 'direct';

/** The subscription-userinfo header uses byte counts and timestamps in seconds. */
export interface SubscriptionUserinfo {
  upload?: number;
  download?: number;
  total?: number;
  expire?: number;
}
