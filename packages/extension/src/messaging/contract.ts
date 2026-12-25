/**
 * Shared RPC parameter and result types for the UI and background.
 * Add new methods to RpcContract and implement their handlers in background/rpc.ts.
 */
import type {
  Diagnostic,
  ExplainKind,
  Explanation,
  Identity,
  Mode,
  Overlay,
  Platform,
  PresetId,
  SiteRule,
  SubscriptionUserinfo,
} from '@proxyhelper/core';
import type { ProxyControl } from '../platform/ports.ts';
import type { ProfileMeta, Settings } from '../storage/schema.ts';

export interface MemberView {
  name: string;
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
  /** The tab predates the identity change and needs a reload. */
  reloadNeeded: boolean;
  /** Settings that could not be applied and the reasons. */
  problems: string[];
  /** Sites excluded from spoofing. */
  excluded: string[];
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

export interface StatusView {
  enabled: boolean;
  mode: Mode;
  preset: PresetId;
  platform: Platform;
  control: ProxyControl;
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
  counts: { errors: number; warnings: number; proxies: number; usable: number };
  missingRuleSets: string[];
  downloading: string[];
  lastApply: { at: number | null; error?: string };
  /** Final exit selected by the primary group or global mode. */
  exit: string | null;
  /** Region inferred from the exit node name. */
  exitRegion?: string;
}

export interface ProfileSummary extends ProfileMeta {
  active: boolean;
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
  explanation: Explanation | null;
  siteRule: SiteRule['action'] | null;
  /** Requests and failures since the most recent navigation. */
  requests: number;
  failures: number;
  /** Latest failed request on this page, with a diagnostic hint. */
  lastFailure?: { url: string; error: string; hint?: FailureHint };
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
    kind: ExplainKind;
    rule: string | null;
    target: string | null;
    via: string[];
    pac: string;
  };
  /** Diagnostic hint for a failed request. */
  hint?: FailureHint;
}

export interface ImportResult {
  added: string[];
  diagnostics: Diagnostic[];
}

export interface ExportResult {
  text: string;
  filename: string;
}

export interface RpcContract {
  /** Check whether the background is available. */
  ping: { params: void; result: { version: string; startedAt: number } };

  getStatus: { params: void; result: StatusView };
  setEnabled: { params: { enabled: boolean }; result: StatusView };
  setMode: { params: { mode: Mode }; result: StatusView };
  selectProxy: { params: { group: string; proxy: string }; result: StatusView };
  testGroup: { params: { group?: string }; result: StatusView };
  refreshProviders: { params: void; result: StatusView };

  listProfiles: { params: void; result: ProfileSummary[] };
  getProfile: { params: { id: string | null }; result: ProfileDetail };
  addRemoteProfile: {
    params: { url: string; name?: string; userAgent?: string; interval?: number };
    result: ProfileSummary;
  };
  addLocalProfile: { params: { name: string; text: string }; result: ProfileSummary };
  refreshProfile: { params: { id: string }; result: ProfileSummary };
  renameProfile: { params: { id: string; name: string }; result: ProfileSummary };
  deleteProfile: { params: { id: string }; result: void };
  saveProfileText: { params: { id: string; text: string }; result: ProfileDetail };
  setActiveProfile: { params: { id: string | null }; result: StatusView };

  getOverlay: { params: void; result: Overlay };
  saveOverlay: { params: { overlay: Overlay }; result: Overlay };
  importLinks: { params: { text: string }; result: ImportResult };

  getSite: { params: void; result: SiteView };
  setSiteRule: {
    params: { domain: string; action: SiteRule['action'] | null };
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
