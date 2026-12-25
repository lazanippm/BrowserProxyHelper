/**
 * Typed storage with default values, writes serialized by Web Locks and startup migrations (ARCHITECTURE §8).
 * Background services use this module for all persistent state.
 */
import type { HealthRecord } from '@proxyhelper/core';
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
  type Overlay,
  type ProfileMeta,
  type Selections,
  type Settings,
} from './schema.ts';

export interface StoreDeps {
  local: KeyValueArea;
  session: KeyValueArea;
  blobs: BlobStore;
  locks: LockPort;
}

const HEALTH_KEY = 'health';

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
    return this.deps.locks.withLock(`ph-key:${key}`, async () => {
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

  // Overrides
  getOverlay(): Promise<Overlay> {
    return this.read<Overlay>(KEYS.overlay, {});
  }

  updateOverlay(change: (overlay: Overlay) => Overlay): Promise<Overlay> {
    return this.update<Overlay>(KEYS.overlay, {}, change);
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
