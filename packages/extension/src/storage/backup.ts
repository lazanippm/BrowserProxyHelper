/**
 * Backup files hold everything the user entered or chose (ADR-024). Files come from outside the extension,
 * so check every value before it reaches storage and refuse the whole file rather than restoring part of it.
 */
import {
  hasProfileContent,
  isPlainObject,
  isPresetId,
  isRuleComment,
  MAX_CONFIG_CHARS,
  parseSubscription,
  parseRuleLine,
} from '@proxyhelper/core';
import { msg } from '../i18n/messages.ts';
import {
  DEFAULT_PROFILE_KEY,
  DEFAULT_SETTINGS,
  type Overlay,
  type ProfileMeta,
  type Settings,
  type UserData,
} from './schema.ts';

const APP = 'ProxyHelper';
/** Increase when an older release could misread a new file. */
export const BACKUP_VERSION = 2;

export interface Backup {
  /** Time of the backup in epoch milliseconds. */
  createdAt: number;
  data: UserData;
  /** Profile text by profile ID. */
  sources: Record<string, string>;
}

/** Clearing the optional base URL means use the default, including in older backup files. */
function normalizeSettings(settings: Partial<Settings>): Partial<Settings> {
  const base = settings.geodataBase;
  if (typeof base !== 'string') return settings;
  return { ...settings, geodataBase: base.trim() || DEFAULT_SETTINGS.geodataBase };
}

export function writeBackup({ createdAt, data, sources }: Backup): string {
  const file = {
    app: APP,
    kind: 'backup',
    version: BACKUP_VERSION,
    createdAt: new Date(createdAt).toISOString(),
    ...data,
    settings: normalizeSettings(data.settings),
    sources,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

type Check = (value: unknown) => boolean;

const isString: Check = (v) => typeof v === 'string';
const isBoolean: Check = (v) => typeof v === 'boolean';
const isTime: Check = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const oneOf =
  (...values: string[]): Check =>
  (v) =>
    values.includes(v as string);
const listOf =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.every(check);
const mapOf =
  (check: Check): Check =>
  (v) =>
    isPlainObject(v) && Object.values(v).every(check);
/** Check the listed fields. Only those named in required must be present. */
const shape =
  (fields: Record<string, Check>, required: string[] = []): Check =>
  (v) =>
    isPlainObject(v) &&
    required.every((key) => v[key] !== undefined) &&
    Object.entries(fields).every(([key, check]) => v[key] === undefined || check(v[key]));

const isWebUrl: Check = (v) => {
  try {
    return typeof v === 'string' && /^https?:$/.test(new URL(v).protocol);
  } catch {
    return false;
  }
};
const isLine: Check = (v) => typeof v === 'string' && !/[\r\n]/.test(v);
const isName: Check = (v) => typeof v === 'string' && v.trim() !== '';

const isIdentityChoice = shape({
  country: isString,
  timezone: isString,
  locales: listOf(isString),
});

const SETTINGS: Record<keyof Settings, Check> = {
  enabled: isBoolean,
  mode: oneOf('rule', 'global', 'direct'),
  activeProfileId: (v) => v === null || typeof v === 'string',
  preset: isPresetId,
  language: oneOf('en', 'zh-CN', 'auto'),
  localResolve: isBoolean,
  bypass: listOf(isString),
  geodataBase: isWebUrl,
  subscriptionUserAgent: isLine,
  autoTest: isBoolean,
  requestLog: isBoolean,
  nodeOrder: oneOf('profile', 'latency'),
  incognito: oneOf('same', 'direct'),
  identity: shape({
    mode: oneOf('off', 'auto', 'fixed'),
    fixed: isIdentityChoice,
    fallback: (v) => v === null || isIdentityChoice(v),
    spoofTimezone: isBoolean,
    spoofLanguage: isBoolean,
    acceptLanguage: isBoolean,
    exitLookup: isBoolean,
    exclude: listOf(isString),
  }),
  webrtc: shape({
    when: oneOf('proxied', 'always', 'never'),
    policy: oneOf('disable_non_proxied_udp', 'default_public_interface_only', 'proxy_only'),
    hideApi: isBoolean,
  }),
};

const isProfile = shape(
  {
    id: (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v) && v !== DEFAULT_PROFILE_KEY,
    name: isName,
    kind: oneOf('remote', 'local'),
    url: isWebUrl,
    userAgent: isLine,
    interval: isTime,
    createdAt: isTime,
    updatedAt: isTime,
    format: isString,
    userinfo: mapOf(isTime),
  },
  ['id', 'name', 'kind', 'createdAt'],
);

const isOverlay = shape({
  rules: listOf(isLine),
  manualRuleBindings: mapOf(mapOf(isName)),
  proxies: listOf(shape({ name: isName, type: isName }, ['name', 'type'])),
  siteRules: listOf(
    shape({ domain: isName, action: oneOf('proxy', 'direct', 'reject') }, ['domain', 'action']),
  ),
});

const PROFILE_FIELDS = [
  'id',
  'name',
  'kind',
  'url',
  'userAgent',
  'interval',
  'createdAt',
  'updatedAt',
  'format',
  'userinfo',
] as const satisfies ReadonlyArray<keyof ProfileMeta>;

const pick = (source: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(
    keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
  );
const unique = (values: unknown[]) => new Set(values).size === values.length;

/** Read a backup file or explain why it cannot be used. */
export function readBackup(text: string): Backup {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error(msg('backup.notBackup'));
  }
  if (!isPlainObject(file) || file.app !== APP || file.kind !== 'backup') {
    throw new Error(msg('backup.notBackup'));
  }
  if (typeof file.version !== 'number' || file.version > BACKUP_VERSION) {
    throw new Error(msg('backup.tooNew'));
  }

  const expect = (path: string, ok: boolean) => {
    if (!ok) throw new Error(msg('backup.damaged', { path }));
  };
  const createdAt = typeof file.createdAt === 'string' ? Date.parse(file.createdAt) : NaN;
  expect('createdAt', Number.isFinite(createdAt));

  const { settings, profiles, overlay, sources } = file;
  expect('settings', isPlainObject(settings));
  const normalized = normalizeSettings(settings as Partial<Settings>);
  for (const [key, check] of Object.entries(SETTINGS)) {
    const value = (normalized as Record<string, unknown>)[key];
    expect(`settings.${key}`, value === undefined || check(value));
  }
  expect('profiles', Array.isArray(profiles));
  const list = profiles as Array<Record<string, unknown>>;
  list.forEach((profile, index) =>
    expect(
      `profiles[${index}]`,
      isProfile(profile) && (profile.kind === 'local' || profile.url !== undefined),
    ),
  );
  expect('profiles', unique(list.map((profile) => profile.id)));
  expect('overlay', isOverlay(overlay));
  const { rules, proxies, siteRules, manualRuleBindings } = overlay as Overlay;
  expect('overlay.proxies', unique((proxies ?? []).map((proxy) => proxy.name)));
  expect('overlay.siteRules', unique((siteRules ?? []).map((rule) => rule.domain)));
  expect('sources', mapOf((v) => typeof v === 'string' && v.length <= MAX_CONFIG_CHARS)(sources));
  const texts = sources as Record<string, string>;
  // Only an inactive legacy subscription that never downloaded can have no source.
  for (const { id, kind, updatedAt } of list as unknown as ProfileMeta[]) {
    const present = Object.hasOwn(texts, id);
    if (
      !present &&
      kind === 'remote' &&
      updatedAt === undefined &&
      normalized.activeProfileId !== id
    )
      continue;
    const path = `sources.${id}`;
    expect(path, present);
    expect(path, hasProfileContent(parseSubscription(texts[id]!).value));
  }
  const isNames = mapOf(mapOf(isString));
  expect('selections', isNames(file.selections));
  expect('manualNames', isNames(file.manualNames));

  const ids = new Set(list.map((profile) => profile.id));
  if (manualRuleBindings) {
    const lines = new Set(rules);
    const names = new Set(proxies?.map((proxy) => proxy.name));
    for (const [key, bindings] of Object.entries(manualRuleBindings)) {
      expect('overlay.manualRuleBindings', key === DEFAULT_PROFILE_KEY || ids.has(key));
      for (const [line, name] of Object.entries(bindings))
        expect(
          'overlay.manualRuleBindings',
          lines.has(line) && parseRuleLine(line).ok && names.has(name),
        );
    }
  }
  const active = normalized.activeProfileId ?? null;
  expect('settings.activeProfileId', active === null || ids.has(active));

  return {
    createdAt,
    data: {
      settings: pick(normalized, Object.keys(DEFAULT_SETTINGS)),
      profiles: list.map((profile) => pick(profile, PROFILE_FIELDS) as unknown as ProfileMeta),
      overlay: {
        ...(manualRuleBindings ? { manualRuleBindings } : {}),
        ...(rules ? { rules } : {}),
        ...(proxies ? { proxies } : {}),
        ...(siteRules
          ? { siteRules: siteRules.map(({ domain, action }) => ({ domain, action })) }
          : {}),
      },
      selections: file.selections as UserData['selections'],
      manualNames: file.manualNames as UserData['manualNames'],
    },
    sources: texts,
  };
}

/** Counts that let the user recognize a backup before it replaces anything. */
export function summarizeBackup({ createdAt, data }: Backup) {
  const { rules = [], proxies = [], siteRules = [] } = data.overlay;
  return {
    createdAt,
    profiles: data.profiles.map((profile) => profile.name),
    proxies: proxies.length,
    rules: rules.filter((line) => line.trim() && !isRuleComment(line)).length,
    siteRules: siteRules.length,
  };
}
