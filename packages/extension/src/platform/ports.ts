/**
 * Background services depend only on these interfaces. The adapters in platform/ implement them,
 * and entrypoints/background.ts supplies the implementations (docs/ARCHITECTURE.md §6).
 */
import type { Platform, RoutingTable } from '@proxyhelper/core';

/** Requests, responses and broadcasts between extension pages and the background. */
export interface MessageTransport {
  /** Send a request and wait for its response. */
  request(message: unknown): Promise<unknown>;
  /**
   * Register a handler that returns undefined for unknown messages so other listeners can handle them.
   * Otherwise, return a response promise. Call the returned function to unregister the handler.
   */
  onRequest(handler: (message: unknown) => Promise<unknown> | undefined): () => void;
}

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

/** Key-value storage backed by storage.local or storage.session. */
export interface KeyValueArea {
  get<T>(key: string): Promise<T | undefined>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  onChanged(listener: (changes: Record<string, StorageChange>) => void): () => void;
}

/** Store original subscriptions, rule sets and proxy lists in IndexedDB. */
export interface BlobStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

/** Mutual exclusion across extension contexts using Web Locks. */
export interface LockPort {
  withLock<T>(name: string, task: () => Promise<T>): Promise<T>;
}

export type ProxyControl =
  | 'controlled_by_this_extension'
  | 'controllable_by_this_extension'
  | 'controlled_by_other_extensions'
  | 'not_controllable';

/** Apply proxy routing through Chromium PAC or Firefox proxy.onRequest. */
export interface ProxyDriver {
  readonly platform: Platform;
  /** Apply the PAC text on Chromium or the routing table on Firefox. */
  apply(table: RoutingTable, pac: string): Promise<void>;
  /** Return control to the browser's system or other proxy settings. */
  release(): Promise<void>;
  getControl(): Promise<ProxyControl>;
  onControlChanged(listener: () => void): () => void;
  onError(listener: (message: string) => void): () => void;
  /**
   * Private windows either follow regular windows (same) or always connect directly (direct).
   * Return false if the extension lacks permission to run in private windows.
   */
  setIncognito(mode: 'same' | 'direct'): Promise<boolean>;
}

/** Observe browser requests without intercepting them. */
export interface RequestEvent {
  requestId: string;
  tabId: number;
  url: string;
  method: string;
  type: string;
  time: number;
  outcome: 'completed' | 'error';
  statusCode?: number;
  error?: string;
  /** IP address the browser connected to. Chromium reports only the first hop (proxy or server). */
  ip?: string;
  fromCache?: boolean;
}

export interface RequestObserver {
  onRequest(listener: (event: RequestEvent) => void): () => void;
}

export interface CommandsPort {
  onCommand(listener: (command: string) => void): () => void;
}

export interface MenuItem {
  id: string;
  title: string;
  contexts: Array<'page' | 'action'>;
}

export interface MenusPort {
  setItems(items: MenuItem[]): Promise<void>;
  onClicked(listener: (id: string, tab: TabInfo | null) => void): () => void;
}

export interface Credential {
  username: string;
  password: string;
}

/** Register onAuthRequired synchronously when creating the adapter. Get credentials from the background on demand. */
export interface AuthPort {
  /**
   * Firefox can send credentials at connection time via proxyAuthorizationHeader (ADR-023).
   * Chromium waits for a 407 challenge before sending credentials.
   */
  readonly preemptive: boolean;
  /**
   * Resolve credentials in the background. A prefetch prepares connection details without a challenge.
   */
  setResolver(
    resolver: (challenger: {
      host: string;
      port: number;
      prefetch?: boolean;
    }) => Promise<Credential | undefined>,
  ): void;
  /** The adapter cancelled a repeated challenge for the same request after the proxy rejected the credentials. */
  onRejected(listener: (challenger: { host: string; port: number }) => void): () => void;
}

export interface SchedulerPort {
  /** Schedule a recurring task in minutes. Reuse an existing alarm with the same period. */
  schedule(name: string, periodMinutes: number): Promise<void>;
  clear(name: string): Promise<void>;
  onAlarm(listener: (name: string) => void): () => void;
}

export interface ActionPort {
  setBadge(text: string, color?: string): Promise<void>;
  setTitle(title: string): Promise<void>;
}

export interface TabInfo {
  id: number;
  url: string;
  incognito: boolean;
}

export interface TabsPort {
  activeTab(): Promise<TabInfo | null>;
  /** All tabs in regular and private windows. */
  list(): Promise<TabInfo[]>;
  reload(tabId: number): Promise<void>;
}

/** Identity scripts for the MAIN world (ADR-009). */
export interface ScriptRegistration {
  /** Run boot, value files and apply in that order. */
  files: string[];
  /** URL match patterns to exclude from injection. */
  excludeMatches: string[];
}

export interface ScriptPort {
  /** Register or replace identity scripts. Pass null to unregister them. */
  setIdentityScripts(registration: ScriptRegistration | null): Promise<void>;
  /** Time zones with generated value files (inject/zones.json). */
  timeZones(): Promise<ReadonlySet<string>>;
}

/** Modify request headers with dynamic declarativeNetRequest rules. */
export interface HeaderPort {
  /** Set Accept-Language or pass null to restore browser defaults. Skip excludedDomains and their subdomains. */
  setAcceptLanguage(value: string | null, excludedDomains: string[]): Promise<void>;
}

export interface WebRtcSetting {
  value: string;
  control: ProxyControl;
}

/** Privacy controls for the WebRTC IP handling policy. */
export interface PrivacyPort {
  /** Null if unsupported by the browser. */
  getWebRtc(): Promise<WebRtcSetting | null>;
  /** Set webRTCIPHandlingPolicy or clear it with null. */
  setWebRtc(policy: string | null): Promise<void>;
  onWebRtcChanged(listener: () => void): () => void;
}

export interface FetchTextOptions {
  /** Set by a DNR session rule (ADR-017). */
  userAgent?: string;
  headers?: Record<string, string>;
  timeoutMs: number;
  maxChars?: number;
}

export interface FetchTextResult {
  status: number;
  text: string;
  headers: Record<string, string>;
}

export interface ProbeResult {
  ok: boolean;
  status?: number;
  /** Milliseconds. */
  ms: number;
  error?: string;
}

/** Network requests from the extension use the current proxy settings. */
export interface HttpPort {
  fetchText(url: string, options: FetchTextOptions): Promise<FetchTextResult>;
  probe(url: string, timeoutMs: number): Promise<ProbeResult>;
}

/** Platform capabilities used by background services. */
export interface PlatformPorts {
  platform: Platform;
  transport: MessageTransport;
  local: KeyValueArea;
  session: KeyValueArea;
  blobs: BlobStore;
  locks: LockPort;
  proxy: ProxyDriver;
  auth: AuthPort;
  scheduler: SchedulerPort;
  action: ActionPort;
  tabs: TabsPort;
  http: HttpPort;
  requests: RequestObserver;
  commands: CommandsPort;
  menus: MenusPort;
  scripts: ScriptPort;
  headers: HeaderPort;
  privacy: PrivacyPort;
  /** Broadcast an event to all extension pages. */
  broadcast(event: unknown): void;
  version: string;
  now(): number;
}
