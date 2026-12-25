/**
 * When changing the schema, increment STORAGE_VERSION and append a migration in migrations.ts (ARCHITECTURE §8).
 */
import type {
  Mode,
  Overlay,
  PresetId,
  ProxyBase,
  SiteRule,
  SubscriptionFormat,
  SubscriptionUserinfo,
} from '@proxyhelper/core';
import { DEFAULT_LANGUAGE, type LanguagePreference } from '../i18n/language.ts';

export const STORAGE_VERSION = 1;

export const DEFAULT_SUBSCRIPTION_UA = 'clash.meta';
export const DEFAULT_GEODATA_BASE = 'https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo';

/** Time zone, language and WebRTC settings (ARCHITECTURE §10). */
export interface IdentitySettings {
  /** Disable spoofing, follow the exit automatically or use a fixed identity. */
  mode: 'off' | 'auto' | 'fixed';
  fixed: IdentityChoice;
  /** Fallback for an unknown exit in auto mode. Null disables spoofing in this case. */
  fallback: IdentityChoice | null;
  /** Enable individual overrides independently. */
  spoofTimezone: boolean;
  spoofLanguage: boolean;
  acceptLanguage: boolean;
  /** Look up unknown exit locations through the proxy using a third-party service. Off by default. */
  exitLookup: boolean;
  /** Exclude these domains and their subdomains from spoofing. */
  exclude: string[];
}

export interface IdentityChoice {
  country?: string;
  timezone?: string;
  locales?: string[];
}

export interface WebRtcSettings {
  /** Restrict WebRTC on proxied connections, always or never. */
  when: 'proxied' | 'always' | 'never';
  /** Value to write to webRTCIPHandlingPolicy. */
  policy: 'disable_non_proxied_udp' | 'default_public_interface_only' | 'proxy_only';
  /** Hide the WebRTC API. This can break video calls. */
  hideApi: boolean;
}

export const DEFAULT_IDENTITY: IdentitySettings = {
  mode: 'off',
  fixed: { country: 'US' },
  fallback: null,
  spoofTimezone: true,
  spoofLanguage: true,
  acceptLanguage: true,
  exitLookup: false,
  // Exclude challenge pages by default because they are sensitive to time zone differences.
  exclude: ['challenges.cloudflare.com'],
};

export const DEFAULT_WEBRTC: WebRtcSettings = {
  when: 'proxied',
  policy: 'disable_non_proxied_udp',
  hideApi: false,
};

export interface Settings {
  /** Turning off the master switch releases control of browser proxy settings. */
  enabled: boolean;
  mode: Mode;
  /** Null selects the default profile of manual nodes and preset rules. */
  activeProfileId: string | null;
  /** Preset for subscriptions containing only nodes and for the default profile. */
  preset: PresetId;
  language: LanguagePreference;
  /** Allow the PAC to resolve hosts locally for IP rules (ADR-008). */
  localResolve: boolean;
  /** Additional bypass entries. */
  bypass: string[];
  geodataBase: string;
  subscriptionUserAgent: string;
  /** Periodic latency tests and automatic selection. */
  autoTest: boolean;
  /** Request logging. */
  requestLog: boolean;
  /** Private windows follow regular windows (same) or always connect directly (direct). */
  incognito: 'same' | 'direct';
  identity: IdentitySettings;
  webrtc: WebRtcSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  mode: 'rule',
  activeProfileId: null,
  preset: 'gfw',
  language: DEFAULT_LANGUAGE,
  localResolve: false,
  bypass: [],
  geodataBase: DEFAULT_GEODATA_BASE,
  subscriptionUserAgent: DEFAULT_SUBSCRIPTION_UA,
  autoTest: true,
  requestLog: true,
  incognito: 'same',
  identity: DEFAULT_IDENTITY,
  webrtc: DEFAULT_WEBRTC,
};

export interface ProfileMeta {
  id: string;
  name: string;
  kind: 'remote' | 'local';
  /** Subscription URL for remote profiles. */
  url?: string;
  /** User-Agent for subscription downloads. Defaults to the value in settings. */
  userAgent?: string;
  /** Automatic refresh interval in seconds. Zero disables automatic updates. */
  interval?: number;
  createdAt: number;
  updatedAt?: number;
  lastAttemptAt?: number;
  lastError?: string;
  format?: SubscriptionFormat;
  userinfo?: SubscriptionUserinfo;
}

export type { Overlay, ProxyBase, SiteRule };

/** Selected member by profile ID (or "default") and group name. */
export type Selections = Record<string, Record<string, string>>;

export const DEFAULT_PROFILE_KEY = 'default';

/** Keys in storage.local. */
export const KEYS = {
  schema: 'schema',
  settings: 'settings',
  profiles: 'profiles',
  overlay: 'overlay',
  selections: 'selections',
  applied: 'applied',
  identity: 'identity',
  identityLookups: 'identity-lookups',
} as const;

/** Key prefixes in IndexedDB. */
export const BLOB = {
  source: (profileId: string) => `source:${profileId}`,
  ruleSet: (key: string) => `ruleset:${key}`,
  proxySet: (key: string) => `proxyset:${key}`,
} as const;

/** Downloaded rule set or proxy list. */
export interface StoredProvider<T> {
  fetchedAt: number;
  content: T;
  error?: string;
}

export interface AppliedRecord {
  hash: string;
  at: number;
  reason: string;
  error?: string;
}

/** Persist the applied identity in storage.local so the worker can check registration after a restart. */
export interface IdentityRecord {
  /** Fingerprint of applied values. Re-register scripts and header rules only when it changes. */
  key: string;
  timezone?: string;
  locales?: string[];
  acceptLanguage: string | null;
  hideWebRtc: boolean;
  /** Time of the last identity change. Pages opened earlier need a reload. */
  changedAt: number;
  error?: string;
}

/** Cache exit IP lookups by node name and server for 24 hours. */
export interface ExitLookupRecord {
  at: number;
  country?: string;
  timezone?: string;
  error?: string;
}
