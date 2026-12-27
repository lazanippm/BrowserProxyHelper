/**
 * Typed storage with default values, writes serialized by Web Locks and startup migrations (ARCHITECTURE §8).
 * Background services use this module for all persistent state.
 */
import {
  parseRuleLine,
  type HealthRecord,
  type RuleCondition,
  type SiteRule,
} from '@proxyhelper/core';
import type { BlobStore, KeyValueArea, LockPort } from '../platform/ports.ts';
import { migrate } from './migrations.ts';
import {
  BLOB,
  DEFAULT_PROFILE_KEY,
  DEFAULT_SETTINGS,
  KEYS,
  type AppliedRecord,
  type ExitLookupRecord,
  type IdentityRecord,
  type ManualNames,
  type Overlay,
  type ProfileMeta,
  type ReplacedData,
  type ScopedSiteRule,
  type Selections,
  type Settings,
  type UserData,
} from './schema.ts';

export interface StoreDeps {
  local: KeyValueArea;
  session: KeyValueArea;
  blobs: BlobStore;
  locks: LockPort;
}

const HEALTH_KEY = 'health';
const SESSION_SITE_RULES_KEY = 'site-rules';
const REPLACED_SITE_RULES_KEY = 'replaced-site-rules';
export type ProxyRenames = Map<string, Map<string, string>>;

/** A rule may have meant a manual node in one profile and a subscription node in another. */
function manualTargets(
  overlay: Overlay,
  profileKey: string,
  previous: Record<string, string> = {},
) {
  const aliases = new Map(Object.entries(previous).map(([name, alias]) => [alias, name]));
  const pinned = overlay.manualRuleBindings?.[profileKey];
  const targets = new Map<string, string>();
  for (const line of overlay.rules ?? []) {
    const parsed = parseRuleLine(line);
    if (!parsed.ok) continue;
    const name = pinned?.[line] ?? aliases.get(parsed.rule.target);
    if (name) targets.set(line, name);
  }
  return targets;
}

/** Match formatting edits without collapsing meaningful whitespace in regular expressions. */
function ruleIdentity(line: string): string {
  const parsed = parseRuleLine(line);
  if (!parsed.ok) return line;
  const condition = (rule: RuleCondition): unknown[] => [
    rule.type,
    rule.children?.map(condition) ?? rule.payload,
    rule.noResolve,
    rule.src,
  ];
  return JSON.stringify([condition(parsed.rule), parsed.rule.target]);
}

/** Drop obsolete bindings when a rule, profile or manual node disappears. */
function pruneBindings(overlay: Overlay, removedProfile?: string): Overlay {
  if (!overlay.manualRuleBindings) return overlay;
  const lines = (overlay.rules ?? []).map((line) => [line, ruleIdentity(line)] as const);
  const names = new Set(overlay.proxies?.map((p) => p.name));
  const bindings: NonNullable<Overlay['manualRuleBindings']> = {};
  for (const [key, entries] of Object.entries(overlay.manualRuleBindings)) {
    if (key === removedProfile) continue;
    const equivalent = new Map(
      Object.entries(entries).map(([line, name]) => [ruleIdentity(line), name]),
    );
    const kept = lines.flatMap(([line, id]) => {
      const name = entries[line] ?? equivalent.get(id);
      return name && names.has(name) ? [[line, name] as const] : [];
    });
    if (kept.length) bindings[key] = Object.fromEntries(kept);
  }
  const next = { ...overlay };
  if (Object.keys(bindings).length) next.manualRuleBindings = bindings;
  else delete next.manualRuleBindings;
  return next;
}

/** Follow an alias change before overwriting the remembered names, even for an inactive profile. */
export function reconcileManualNames(
  overlay: Overlay,
  profileKey: string,
  previous: Record<string, string> | undefined,
  names: Record<string, string>,
) {
  const renamed = new Map<string, string>();
  for (const [name, from] of Object.entries(previous ?? {})) {
    if (Object.hasOwn(names, name) && names[name] !== from) renamed.set(from, names[name]!);
  }
  const bindings = { ...overlay.manualRuleBindings };
  const moved = [...manualTargets(overlay, profileKey, previous)].filter(([line, name]) => {
    const parsed = parseRuleLine(line);
    return parsed.ok && Object.hasOwn(names, name) && names[name] !== parsed.rule.target;
  });
  if (moved.length) bindings[profileKey] = Object.fromEntries(moved);
  else if (bindings[profileKey]) delete bindings[profileKey];
  else return { overlay, renamed };
  const next = { ...overlay };
  if (Object.keys(bindings).length) next.manualRuleBindings = bindings;
  else delete next.manualRuleBindings;
  return { overlay: next, renamed };
}

/** A checked edit of a manual proxy with its effects on every profile. */
export interface ManualEdit {
  overlay: Overlay;
  renames: ProxyRenames;
  names: ManualNames;
}

function renameSelections(selected: Record<string, string>, names: ReadonlyMap<string, string>) {
  return Object.fromEntries(
    Object.entries(selected).map(([group, member]) => [group, names.get(member) ?? member]),
  );
}

/** Fill missing fields, including nested defaults, so older settings remain usable. */
function withDefaults(stored: Partial<Settings>): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    identity: { ...DEFAULT_SETTINGS.identity, ...stored.identity },
    webrtc: { ...DEFAULT_SETTINGS.webrtc, ...stored.webrtc },
  };
}

export class Store {
  private ready: Promise<void> | null = null;

  constructor(private readonly deps: StoreDeps) {}

  /** Run migrations before first access. */
  init(): Promise<void> {
    this.ready ??= this.deps.locks.withLock('ph-storage', () => migrate(this.deps.local));
    return this.ready;
  }

  private async read<T>(key: string, fallback: T): Promise<T> {
    await this.init();
    return (await this.deps.local.get<T>(key)) ?? fallback;
  }

  private async update<T>(key: string, fallback: T, change: (current: T) => T): Promise<T> {
    await this.init();
    // Manual edits update these keys in one write. Serialize other writers against that edit.
    const lock = key === KEYS.selections || key === KEYS.manualNames ? KEYS.overlay : key;
    return this.deps.locks.withLock(`ph-key:${lock}`, async () => {
      const next = change((await this.deps.local.get<T>(key)) ?? fallback);
      await this.deps.local.set({ [key]: next });
      return next;
    });
  }

  // Settings
  async getSettings(): Promise<Settings> {
    return withDefaults(await this.read<Partial<Settings>>(KEYS.settings, {}));
  }

  updateSettings(patch: Partial<Settings>): Promise<Settings> {
    return this.update<Partial<Settings>>(KEYS.settings, {}, (current) => ({
      ...current,
      ...patch,
    })).then(withDefaults);
  }

  // Profiles
  listProfiles(): Promise<ProfileMeta[]> {
    return this.read<ProfileMeta[]>(KEYS.profiles, []);
  }

  async getProfile(id: string): Promise<ProfileMeta | undefined> {
    return (await this.listProfiles()).find((p) => p.id === id);
  }

  saveProfile(meta: ProfileMeta): Promise<ProfileMeta[]> {
    return this.update<ProfileMeta[]>(KEYS.profiles, [], (list) => {
      const index = list.findIndex((p) => p.id === meta.id);
      if (index < 0) return [...list, meta];
      const next = [...list];
      next[index] = meta;
      return next;
    });
  }

  async patchProfile(id: string, patch: Partial<ProfileMeta>): Promise<ProfileMeta | undefined> {
    let updated: ProfileMeta | undefined;
    await this.update<ProfileMeta[]>(KEYS.profiles, [], (list) =>
      list.map((p) => (p.id === id ? (updated = { ...p, ...patch }) : p)),
    );
    return updated;
  }

  async deleteProfile(id: string): Promise<void> {
    await this.update<ProfileMeta[]>(KEYS.profiles, [], (list) => list.filter((p) => p.id !== id));
    await this.update<Selections>(KEYS.selections, {}, (all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    await this.update<ManualNames>(KEYS.manualNames, {}, (all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    await this.updateOverlay((overlay) => pruneBindings(overlay, id));
    await this.deleteBlobs(id);
  }

  /** Delete the text and downloaded lists of a profile. */
  private async deleteBlobs(id: string): Promise<void> {
    await this.deps.blobs.delete(BLOB.source(id));
    for (const key of await this.deps.blobs.keys(`ruleset:${id}:`))
      await this.deps.blobs.delete(key);
    for (const key of await this.deps.blobs.keys(`proxyset:${id}:`))
      await this.deps.blobs.delete(key);
  }

  getSource(id: string): Promise<string | undefined> {
    return this.deps.blobs.get<string>(BLOB.source(id));
  }

  setSource(id: string, text: string): Promise<void> {
    return this.deps.blobs.set(BLOB.source(id), text);
  }

  // Backups
  private async readData(): Promise<UserData> {
    return {
      settings: await this.read<Partial<Settings>>(KEYS.settings, {}),
      profiles: await this.listProfiles(),
      overlay: await this.getOverlay(),
      selections: await this.read<Selections>(KEYS.selections, {}),
      manualNames: await this.read<ManualNames>(KEYS.manualNames, {}),
    };
  }

  /** Hold every lock that guards user data. All callers take them in this order. */
  private withUserData<T>(task: () => Promise<T>): Promise<T> {
    return [KEYS.settings, KEYS.profiles, KEYS.overlay].reduceRight<() => Promise<T>>(
      (inner, key) => () => this.deps.locks.withLock(`ph-key:${key}`, inner),
      task,
    )();
  }

  /** Restore starts with no temporary overrides. Undo can recover them only in the same browser session. */
  private async writeData(data: UserData, replaced: ReplacedData | null): Promise<void> {
    const { session, local } = this.deps;
    const current = await this.getSessionSiteRules();
    const previous = (await session.get<SiteRule[]>(REPLACED_SITE_RULES_KEY)) ?? [];
    // Change both rule sets under the overlay lock. Never copy temporary domains to persistent storage.
    await this.deps.locks.withLock('ph-health', () =>
      session.set({
        [HEALTH_KEY]: {},
        [SESSION_SITE_RULES_KEY]: replaced ? [] : previous,
        [REPLACED_SITE_RULES_KEY]: replaced ? current : [],
      }),
    );
    try {
      await local.set({
        [KEYS.settings]: data.settings,
        [KEYS.profiles]: data.profiles,
        [KEYS.overlay]: data.overlay,
        [KEYS.selections]: data.selections,
        [KEYS.manualNames]: data.manualNames,
        [KEYS.replaced]: replaced,
      });
    } catch (error) {
      await session.set({
        [SESSION_SITE_RULES_KEY]: current,
        [REPLACED_SITE_RULES_KEY]: previous,
      });
      throw error;
    }
  }

  async readUserData(): Promise<{ data: UserData; sources: Record<string, string> }> {
    await this.init();
    return this.withUserData(async () => {
      const data = await this.readData();
      const sources: Record<string, string> = {};
      for (const { id } of data.profiles) {
        const text = await this.getSource(id);
        if (text !== undefined) sources[id] = text;
      }
      return { data, sources };
    });
  }

  /** Replace all user data. The profiles need new IDs, because the old ones stay until the undo period ends. */
  async replaceUserData(
    data: UserData,
    sources: Record<string, string>,
    now: number,
  ): Promise<void> {
    await this.init();
    // Keep the prior undo point until the new sources and the replacement are committed.
    let dropped: ProfileMeta[];
    try {
      for (const [id, text] of Object.entries(sources)) await this.setSource(id, text);
      dropped = await this.withUserData(async () => {
        const previous = await this.getReplaced();
        const current = await this.readData();
        await this.writeData(data, { at: now, data: current });
        const kept = new Set([...current.profiles, ...data.profiles].map(({ id }) => id));
        return previous?.data.profiles.filter(({ id }) => !kept.has(id)) ?? [];
      });
    } catch (error) {
      // The caller allocated fresh IDs for the incoming sources.
      for (const id of Object.keys(sources)) await this.deps.blobs.delete(BLOB.source(id));
      throw error;
    }
    for (const { id } of dropped) await this.deleteBlobs(id);
  }

  getReplaced(): Promise<ReplacedData | null> {
    return this.read<ReplacedData | null>(KEYS.replaced, null);
  }

  /** Check expiry under the same locks as restore, even when the cleanup alarm has not run. */
  async undoReplace(cutoff: number): Promise<void> {
    await this.init();
    const dropped = await this.withUserData(async () => {
      const replaced = await this.getReplaced();
      if (!replaced) return [];
      if (replaced.at <= cutoff) return this.discardReplaced(replaced);
      const { profiles } = await this.readData();
      await this.writeData(replaced.data, null);
      const kept = new Set(replaced.data.profiles.map((profile) => profile.id));
      return profiles.filter((profile) => !kept.has(profile.id));
    });
    for (const { id } of dropped) await this.deleteBlobs(id);
  }

  private async discardReplaced(replaced: ReplacedData): Promise<ProfileMeta[]> {
    await this.deps.local.set({ [KEYS.replaced]: null });
    await this.deps.session.set({ [REPLACED_SITE_RULES_KEY]: [] });
    const used = new Set((await this.listProfiles()).map((profile) => profile.id));
    return replaced.data.profiles.filter(({ id }) => !used.has(id));
  }

  /** Delete only an expired undo point. A new restore may have replaced it since the alarm fired. */
  async expireReplaced(cutoff: number): Promise<void> {
    if (!(await this.getReplaced())) return;
    const dropped = await this.withUserData(async () => {
      const replaced = await this.getReplaced();
      return replaced && replaced.at <= cutoff ? this.discardReplaced(replaced) : [];
    });
    for (const { id } of dropped) await this.deleteBlobs(id);
  }

  // Overrides
  getOverlay(): Promise<Overlay> {
    return this.read<Overlay>(KEYS.overlay, {});
  }

  updateOverlay(change: (overlay: Overlay) => Overlay): Promise<Overlay> {
    return this.update<Overlay>(KEYS.overlay, {}, (current) => pruneBindings(change(current)));
  }

  async manualRuleTargets(profileKey: string, overlay: Overlay) {
    const all = await this.read<ManualNames>(KEYS.manualNames, {});
    return manualTargets(overlay, profileKey, all[profileKey]);
  }

  /** A restore or site edit must not mix temporary and persistent rules from different states. */
  private async readSiteRules() {
    await this.init();
    return this.deps.locks.withLock(`ph-key:${KEYS.overlay}`, async () => ({
      overlay: await this.getOverlay(),
      temporary: await this.getSessionSiteRules(),
    }));
  }

  /** The overlay with the site rules of this browser session. Use it for routing only, never for saving. */
  async getRoutingOverlay(): Promise<Overlay> {
    const { overlay, temporary } = await this.readSiteRules();
    if (!temporary.length) return overlay;
    return { ...overlay, siteRules: [...temporary, ...(overlay.siteRules ?? [])] };
  }

  async getSiteRules(): Promise<ScopedSiteRule[]> {
    const { overlay, temporary } = await this.readSiteRules();
    const scoped = (rules: SiteRule[], temporary: boolean) =>
      rules.map((rule) => ({ ...rule, temporary }));
    return [...scoped(temporary, true), ...scoped(overlay.siteRules ?? [], false)];
  }

  /** Replace the rule of one site, or remove it if action is null. */
  async setSiteRule(
    domain: string,
    action: SiteRule['action'] | null,
    temporary: boolean,
  ): Promise<void> {
    await this.init();
    await this.deps.locks.withLock(`ph-key:${KEYS.overlay}`, async () => {
      const change = (rules: SiteRule[], add: boolean) => {
        const others = rules.filter((rule) => rule.domain !== domain);
        return action && add ? [{ domain, action }, ...others] : others;
      };
      const overlay = await this.getOverlay();
      const saved = overlay.siteRules ?? [];
      // Leave no trace of a temporary rule in persistent storage.
      if (!temporary || saved.some((rule) => rule.domain === domain)) {
        await this.deps.local.set({
          [KEYS.overlay]: { ...overlay, siteRules: change(saved, !temporary) },
        });
      }
      await this.deps.session.set({
        [SESSION_SITE_RULES_KEY]: change(await this.getSessionSiteRules(), temporary),
      });
    });
  }

  private async getSessionSiteRules(): Promise<SiteRule[]> {
    return (await this.deps.session.get<SiteRule[]>(SESSION_SITE_RULES_KEY)) ?? [];
  }

  // Selections and health records
  async getSelections(profileKey: string): Promise<Record<string, string>> {
    return (await this.read<Selections>(KEYS.selections, {}))[profileKey] ?? {};
  }

  async setSelection(profileKey: string, group: string, member: string): Promise<void> {
    await this.update<Selections>(KEYS.selections, {}, (all) => ({
      ...all,
      [profileKey]: { ...(all[profileKey] ?? {}), [group]: member },
    }));
  }

  /**
   * Keep selections on the same manual proxies. An updated subscription can bring in a proxy with the same name,
   * and the saved name would then silently mean the other server. Compare with the previous build of the profile.
   */
  async followManualNames(profileKey: string, names: Record<string, string>): Promise<void> {
    const changed = (known: Record<string, string> | undefined) =>
      !known ||
      Object.keys(known).length !== Object.keys(names).length ||
      Object.entries(names).some(([name, resolved]) => known[name] !== resolved);
    if (!changed((await this.read<ManualNames>(KEYS.manualNames, {}))[profileKey])) return;

    const renamed = await this.deps.locks.withLock(`ph-key:${KEYS.overlay}`, async () => {
      const all = await this.read<ManualNames>(KEYS.manualNames, {});
      const overlay = await this.getOverlay();
      const migration = reconcileManualNames(overlay, profileKey, all[profileKey], names);
      const { renamed } = migration;
      const selections = await this.read<Selections>(KEYS.selections, {});
      const selected = selections[profileKey];
      if (selected && renamed.size) selections[profileKey] = renameSelections(selected, renamed);
      await this.deps.local.set({
        ...(migration.overlay !== overlay ? { [KEYS.overlay]: migration.overlay } : {}),
        [KEYS.manualNames]: { ...all, [profileKey]: names },
        ...(renamed.size ? { [KEYS.selections]: selections } : {}),
      });
      return renamed;
    });
    if (renamed.size) await this.clearHealth(new Map([[profileKey, renamed]]));
  }

  /** Commit an edit and all affected selections together, using each profile's actual aliases. */
  async editManual(
    change: (current: Overlay, previous: ManualNames) => Promise<ManualEdit>,
  ): Promise<Overlay> {
    await this.init();
    const { overlay, renames } = await this.deps.locks.withLock(
      `ph-key:${KEYS.overlay}`,
      async () => {
        const edit = await change(
          await this.getOverlay(),
          await this.read<ManualNames>(KEYS.manualNames, {}),
        );
        const all = await this.read<Selections>(KEYS.selections, {});
        for (const [key, names] of edit.renames) {
          if (all[key]) all[key] = renameSelections(all[key], names);
        }
        await this.deps.local.set({
          [KEYS.overlay]: pruneBindings(edit.overlay),
          [KEYS.selections]: all,
          [KEYS.manualNames]: edit.names,
        });
        return edit;
      },
    );
    await this.clearHealth(renames);
    return overlay;
  }

  async getHealth(profileKey: string): Promise<Record<string, HealthRecord>> {
    const all =
      (await this.deps.session.get<Record<string, Record<string, HealthRecord>>>(HEALTH_KEY)) ?? {};
    return all[profileKey] ?? {};
  }

  async mergeHealth(profileKey: string, records: Record<string, HealthRecord>): Promise<void> {
    await this.deps.locks.withLock('ph-health', async () => {
      const all =
        (await this.deps.session.get<Record<string, Record<string, HealthRecord>>>(HEALTH_KEY)) ??
        {};
      all[profileKey] = { ...(all[profileKey] ?? {}), ...records };
      await this.deps.session.set({ [HEALTH_KEY]: all });
    });
  }

  /** Forget measurements for a proxy whose server changed. */
  private async clearHealth(renames: ProxyRenames): Promise<void> {
    await this.deps.locks.withLock('ph-health', async () => {
      const all =
        (await this.deps.session.get<Record<string, Record<string, HealthRecord>>>(HEALTH_KEY)) ??
        {};
      for (const [key, names] of renames) {
        const records = all[key];
        if (!records) continue;
        for (const [from, to] of names) {
          delete records[from];
          delete records[to];
        }
      }
      await this.deps.session.set({ [HEALTH_KEY]: all });
    });
  }

  // Applied routing state
  getApplied(): Promise<AppliedRecord | undefined> {
    return this.read<AppliedRecord | undefined>(KEYS.applied, undefined);
  }

  async setApplied(record: AppliedRecord): Promise<void> {
    await this.init();
    await this.deps.local.set({ [KEYS.applied]: record });
  }

  // Identity
  getIdentityRecord(): Promise<IdentityRecord | undefined> {
    return this.read<IdentityRecord | undefined>(KEYS.identity, undefined);
  }

  async setIdentityRecord(record: IdentityRecord): Promise<void> {
    await this.init();
    await this.deps.local.set({ [KEYS.identity]: record });
  }

  getLookups(): Promise<Record<string, ExitLookupRecord>> {
    return this.read<Record<string, ExitLookupRecord>>(KEYS.identityLookups, {});
  }

  async setLookup(key: string, record: ExitLookupRecord): Promise<void> {
    await this.update<Record<string, ExitLookupRecord>>(KEYS.identityLookups, {}, (all) => {
      const next = { ...all, [key]: record };
      // Keep the latest 200 entries.
      const keys = Object.keys(next).sort((a, b) => next[b]!.at - next[a]!.at);
      for (const old of keys.slice(200)) delete next[old];
      return next;
    });
  }

  // Large objects
  get blobs(): BlobStore {
    return this.deps.blobs;
  }

  /** Key used for selections and health records of the active profile. */
  static profileKey(activeProfileId: string | null): string {
    return activeProfileId ?? DEFAULT_PROFILE_KEY;
  }
}
