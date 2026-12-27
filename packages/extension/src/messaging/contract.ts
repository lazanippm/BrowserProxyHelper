/**
 * Shared RPC parameter and result types for the UI and background.
 * Add new methods to RpcContract and implement their handlers in background/rpc.ts.
 */
import type {
  Diagnostic,
  ExplainKind,
  Explanation,
  Identity,
  ManualProxyType,
  Mode,
  Overlay,
  Platform,
  PresetId,
  ProxyBase,
  SiteRule,
  SubscriptionUserinfo,
} from '@proxyhelper/core';
import type { ProxyControl } from '../platform/ports.ts';
import type { ProfileMeta, ScopedSiteRule, Settings } from '../storage/schema.ts';

export type { ScopedSiteRule };

export interface MemberView {
  name: string;
  /** Key of the corresponding manual entry, even when its route has an alias. */
  manualName?: string;
  /** Localized label for a built-in name. Keep the original name for routing. */
  label?: string;
  kind: 'proxy' | 'group' | 'builtin';
  /** Proxy protocol, e.g. HTTP, SOCKS5 or VMess. */
  type?: string;
  usable: boolean;
  reason?: string;
  delay?: number | null;
  alive?: boolean;
  testedAt?: number;
  /** Why the last latency test failed: a timeout, an unexpected HTTP status, or no connection if absent. */
  failure?: 'timeout' | number;
  origin?: 'config' | 'provider' | 'manual';
  /** Two-letter ISO 3166-1 region code inferred from the name for the UI flag. */
  region?: string;
}

export interface GroupView {
  name: string;
  /** Localized label for a built-in name. Keep the original name for routing. */
  label?: string;
  type: string;
  /** Active member. */
  now: string | null;
  hidden: boolean;
  /** Allows manual selection for select groups and GLOBAL. */
  selectable: boolean;
  empty?: 'filtered' | 'unsupported';
  members: MemberView[];
}

/** Time zone, language and WebRTC state. See background/identity.ts. */
export interface IdentityView {
  mode: 'off' | 'auto' | 'fixed';
  /** Resolved identity, even if it could not be applied. */
  identity: Identity;
  /** Values applied to pages. Null if no scripts were injected. */
  applied: {
    timezone?: string;
    locales?: string[];
    acceptLanguage: string | null;
    hideWebRtc: boolean;
    changedAt: number;
  } | null;
  siteAccess: SiteAccess;
  /** The tab predates the identity change and needs a reload. */
  reloadNeeded: boolean;
  /** Settings that could not be applied and the reasons. */
  problems: string[];
  /** Number of domains that keep their real values. */
  excluded: number;
  /** Number of direct domains above the limit. They see the exit identity. */
  omitted: number;
  lookup: {
    enabled: boolean;
    status: 'idle' | 'pending' | 'ok' | 'error';
    country?: string;
    timezone?: string;
    at?: number;
    error?: string;
  };
  webrtc: {
    supported: boolean;
    /** Requested policy, or null to return control to the browser. */
    desired: string | null;
    /** Current browser setting. */
    value: string | null;
    control: ProxyControl | null;
  };
}

/**
 * Whether the user lets the extension work on every site. On the others, the identity stays real ('limited')
 * and Firefox also skips the proxy ('unrouted').
 */
export type SiteAccess = 'all' | 'limited' | 'unrouted';

/**
 * What private windows do. `off` means that the browser keeps the extension out of them, which is the default
 * after installation. They then connect as if ProxyHelper were not there.
 */
export type PrivateWindows = 'off' | 'same' | 'direct';

/** A route from the routing table, or the setting that sends private windows around it. */
/**
 * The core knows only the routing table. Private windows can bypass it, and requests in the log may have been made
 * while ProxyHelper was off or did not control the proxy (unrouted).
 */
export type RouteKind = ExplainKind | 'private' | 'unrouted';
export type RouteView = Omit<Explanation, 'kind'> & { kind: RouteKind };

export interface StatusView {
  enabled: boolean;
  mode: Mode;
  preset: PresetId;
  platform: Platform;
  control: ProxyControl;
  siteAccess: SiteAccess;
  privateWindows: PrivateWindows;
  profile: {
    id: string | null;
    name: string;
    kind: 'remote' | 'local' | 'default';
    updatedAt?: number;
    lastError?: string;
    userinfo?: SubscriptionUserinfo;
  };
  primaryGroup: string | null;
  groups: GroupView[];
  nodeOrder: Settings['nodeOrder'];
  counts: { errors: number; warnings: number; proxies: number; usable: number };
  missingRuleSets: string[];
  /** Why the first of them could not be downloaded. */
  missingReason?: string;
  downloading: string[];
  lastApply: { at: number | null; error?: string };
  /** Final exit selected by the primary group or global mode. */
  exit: string | null;
  /** Region inferred from the exit node name. */
  exitRegion?: string;
  /** Chromium still signs in to the address of the exit with the login of another proxy. */
  exitKeepsLogin?: boolean;
}

export interface ProfileSummary extends ProfileMeta {
  active: boolean;
}

/** The profile to use after a local import. A backup of another extension can add more. */
export interface ImportedProfile extends ProfileSummary {
  /** Names of further profiles from the same backup. */
  others: string[];
  /** Messages about parts of the backup that profiles cannot express. */
  notConverted: string[];
}

export interface ProfileDetail {
  id: string | null;
  name: string;
  kind: 'remote' | 'local' | 'default';
  text: string;
  editable: boolean;
  diagnostics: Diagnostic[];
  stats: {
    proxies: number;
    usable: number;
    groups: number;
    rules: number;
    skippedRules: number;
    byType: Record<string, number>;
  };
}

export interface SiteView {
  url: string | null;
  host: string | null;
  /** Registrable domain used by site rules. */
  domain: string | null;
  /** Whether this page can use the proxy (HTTP or HTTPS). */
  supported: boolean;
  explanation: RouteView | null;
  /** Exit that the page used if it differs from the explanation, with the same meaning as in LogEntryView. */
  otherExit?: string;
  siteRule: SiteRule['action'] | null;
  /**
   * Whether the site rule ends with the browser session. Without a rule, whether a new one should. It should in a
   * private window.
   */
  temporary: boolean;
  /** The tab belongs to a private window. The request log leaves out its requests. */
  incognito: boolean;
  /** Requests and failures since the most recent navigation. */
  requests: number;
  failures: number;
  /** Requests stopped by a rule, which are not failures. */
  blocked: number;
  /**
   * Latest failed request with a diagnostic hint. A blocked request counts only if it is the page itself, which
   * page tells.
   */
  lastFailure?: { url: string; error: string; page: boolean; hint?: FailureHint };
  /** Domains with failed requests, then those with blocked requests only. */
  problems: SiteProblem[];
}

/** Failed and blocked requests of the current page to one registrable domain. */
export interface SiteProblem {
  domain: string;
  failures: number;
  blocked: number;
  /** Error and route of the latest one. */
  error: string;
  route: LogEntryView['route'];
  /** Site rule of this domain now, with the same meaning as in SiteView. */
  siteRule: SiteRule['action'] | null;
  temporary: boolean;
}

/** Keys for localized failure hints from background/diagnose.ts. */
export type FailureHintKey =
  | 'blocked'
  | 'auth-no-challenge'
  | 'auth-refused'
  | 'auth-rejected'
  | 'auth-missing'
  | 'tunnel-refused'
  | 'proxy-unreachable'
  | 'proxy-closed'
  | 'proxy-certificate'
  | 'proxy-timeout'
  | 'socks-failed';

export interface FailureHint {
  key: FailureHintKey;
  /** Parameters include node name, proxy host:port, matched rule and warm-up HTTP status. */
  params: Record<string, string>;
}

export interface LogEntryView {
  time: number;
  tabId: number;
  method: string;
  type: string;
  url: string;
  host: string;
  outcome: 'completed' | 'error';
  statusCode?: number;
  error?: string;
  ip?: string;
  fromCache?: boolean;
  /** Route at request time, independent of later changes to nodes or rules. */
  route: {
    kind: RouteKind;
    rule: string | null;
    origin: Explanation['origin'];
    target: string | null;
    via: string[];
    pac: string;
  };
  /**
   * Exit that the browser used instead of the one on the route, for example after a failover. A proxy name, DIRECT
   * or the address of an unknown proxy. Only Firefox reports what it used.
   */
  otherExit?: string;
  /** Diagnostic hint for a failed request. */
  hint?: FailureHint;
}

export interface ImportResult {
  added: string[];
  /** Number of added proxies this browser cannot use. */
  unusable: number;
  /** Input lines that could not be read, so the user can correct them. */
  rejected: string[];
  diagnostics: Diagnostic[];
}

export interface ExportResult {
  text: string;
  filename: string;
}

/** What a backup file contains, so the user can recognize it before it replaces anything. */
export interface BackupSummary {
  createdAt: number;
  profiles: string[];
  /** Number of manual proxies, custom rules and site rules. */
  proxies: number;
  rules: number;
  siteRules: number;
}

export interface RpcContract {
  /** Check whether the background is available. */
  ping: { params: void; result: { version: string; startedAt: number } };

  getStatus: { params: void; result: StatusView };
  setEnabled: { params: { enabled: boolean }; result: StatusView };
  setMode: { params: { mode: Mode }; result: StatusView };
  setNodeOrder: { params: { order: Settings['nodeOrder'] }; result: StatusView };
  selectProxy: { params: { group: string; proxy: string }; result: StatusView };
  /** Measure every proxy in a group (the primary group by default), or only the named proxy. */
  testGroup: { params: { group?: string; proxy?: string }; result: StatusView };
  /** Open the browser's list of extensions or, on Chromium, the details of this one. */
  openExtensions: { params: { self?: boolean }; result: void };
  /** Download all rule sets and proxy lists again. */
  refreshProviders: { params: void; result: StatusView };
  /** Download only those that are missing or out of date. */
  retryDownloads: { params: void; result: StatusView };

  listProfiles: { params: void; result: ProfileSummary[] };
  getProfile: { params: { id: string | null }; result: ProfileDetail };
  addRemoteProfile: {
    params: { url: string; name?: string; userAgent?: string; interval?: number };
    result: ProfileSummary;
  };
  addLocalProfile: { params: { name: string; text: string }; result: ImportedProfile };
  refreshProfile: { params: { id: string }; result: ProfileSummary };
  renameProfile: { params: { id: string; name: string }; result: ProfileSummary };
  deleteProfile: { params: { id: string }; result: void };
  saveProfileText: { params: { id: string; text: string }; result: ProfileDetail };
  setActiveProfile: { params: { id: string | null }; result: StatusView };

  getOverlay: { params: void; result: Overlay };
  /** Each method changes one part of the overlay, so open pages cannot overwrite each other. */
  saveCustomRules: { params: { rules: string[]; base?: string }; result: Overlay };
  /** Add a manual proxy or update the one named in replaces. Index restores a deleted entry. */
  saveManualProxy: {
    params: { proxy: ProxyBase; replaces?: string; index?: number };
    result: Overlay;
  };
  removeManualProxy: { params: { name: string }; result: Overlay };
  /** Add proxies from share links and plain addresses, one per line. plainType is the protocol of the latter. */
  importLinks: { params: { text: string; plainType?: ManualProxyType }; result: ImportResult };

  getSite: { params: void; result: SiteView };
  /** Site rules in effect, including those that end with the browser session. */
  getSiteRules: { params: void; result: ScopedSiteRule[] };
  /** Replace the rule of a site. Null removes it. */
  setSiteRule: {
    params: { domain: string; action: SiteRule['action'] | null; temporary?: boolean };
    result: SiteView;
  };
  explain: { params: { url: string }; result: Explanation };

  getLog: {
    params: { tabId?: number; failuresOnly?: boolean; search?: string; limit?: number };
    result: LogEntryView[];
  };
  clearLog: { params: { tabId?: number }; result: void };

  exportConfig: {
    params: { id: string | null; includeOverlay: boolean; redact: boolean };
    result: ExportResult;
  };

  /** Everything the user entered or chose, as one file with credentials. */
  createBackup: { params: void; result: ExportResult };
  /** Check a backup file without changing anything. */
  inspectBackup: { params: { text: string }; result: BackupSummary };
  /** Replace all user data with the backup. */
  restoreBackup: { params: { text: string }; result: void };
  /** Time of the last restore, or null once it can no longer be undone. */
  getRestore: { params: void; result: { at: number } | null };
  undoRestore: { params: void; result: void };

  /** Set activeTab to check whether the active tab needs a reload. */
  getIdentity: { params: { activeTab?: boolean }; result: IdentityView };
  /** Apply the new identity by reloading the active tab or all web tabs. */
  reloadTabs: { params: { scope: 'active' | 'all' }; result: { reloaded: number } };
  /** Look up the exit IP location again, bypassing the cache. */
  refreshLookup: { params: void; result: IdentityView };

  getSettings: { params: void; result: Settings };
  updateSettings: { params: { patch: Partial<Settings> }; result: Settings };
}

export type RpcMethod = keyof RpcContract;
export type RpcParams<M extends RpcMethod> = RpcContract[M]['params'];
export type RpcResult<M extends RpcMethod> = RpcContract[M]['result'];

export interface RpcRequest<M extends RpcMethod = RpcMethod> {
  kind: 'ph-rpc';
  method: M;
  params: RpcParams<M>;
}

export type RpcResponse<M extends RpcMethod = RpcMethod> =
  { ok: true; result: RpcResult<M> } | { ok: false; error: { code: string; message: string } };

export function isRpcRequest(value: unknown): value is RpcRequest {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'ph-rpc' &&
    typeof (value as { method?: unknown }).method === 'string'
  );
}

/** Events broadcast from the background to all extension pages. */
export interface BackgroundEvent {
  kind: 'ph-event';
  type: 'state-changed' | 'profiles-changed' | 'log-changed' | 'identity-changed';
}

export function isBackgroundEvent(value: unknown): value is BackgroundEvent {
  return (
    typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'ph-event'
  );
}
