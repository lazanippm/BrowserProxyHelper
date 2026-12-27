/**
 * Profiles and subscriptions (ARCHITECTURE §7, ProfileService and SubscriptionService).
 * Preserve the original subscription text (ADR-003) and keep the last copy if a download fails.
 */
import {
  MAX_CONFIG_CHARS,
  hasProfileContent,
  parseContentDispositionName,
  parseSubscription,
  parseSwitchyBackup,
  parseUpdateInterval,
  parseUserinfo,
  type Diagnostic,
  type ParsedSubscription,
} from '@proxyhelper/core';
import type { PlatformPorts } from '../platform/ports.ts';
import type { ProfileMeta } from '../storage/schema.ts';
import type { Store } from '../storage/store.ts';
import { msg } from '../i18n/messages.ts';

const DEFAULT_INTERVAL = 24 * 3600;

export class ProfileError extends Error {
  constructor(
    message: string,
    readonly diagnostics: Diagnostic[] = [],
  ) {
    super(message);
    this.name = 'ProfileError';
  }
}

function newId(): string {
  return crypto.randomUUID();
}

function unreadable(diagnostics: Diagnostic[]): ProfileError {
  const reason = diagnostics.find((d) => d.level === 'error') ?? diagnostics[0];
  const detail = [reason?.path, reason?.message].filter(Boolean).join(' · ');
  return new ProfileError(detail || msg('profile.empty'), diagnostics);
}

/** Parse profile text, rejecting content without a configuration or any proxies. */
function parseProfile(text: string): ParsedSubscription {
  const { value, diagnostics } = parseSubscription(text);
  if (!hasProfileContent(value)) throw unreadable(diagnostics);
  return value;
}

/** A local import. Backups of other extensions can hold several profiles. */
export interface LocalImport {
  /** The new profiles, starting with the one to use. */
  added: [ProfileMeta, ...ProfileMeta[]];
  /** What a backup of another extension contains that profiles cannot express. */
  notConverted: string[];
}

function hostOfUrl(url: string): string | null {
  try {
    return /^https?:$/.test(new URL(url).protocol) ? new URL(url).hostname : null;
  } catch {
    return null;
  }
}

export class ProfileService {
  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly onChanged: (profileId: string) => Promise<void>,
  ) {}

  async addRemote(input: {
    url: string;
    name?: string;
    userAgent?: string;
    interval?: number;
  }): Promise<ProfileMeta> {
    const url = input.url.trim();
    const host = hostOfUrl(url);
    if (!host) throw new ProfileError(msg('profile.badUrl'));
    const meta: ProfileMeta = {
      id: newId(),
      name: input.name?.trim() || host,
      kind: 'remote',
      url,
      interval: input.interval ?? DEFAULT_INTERVAL,
      createdAt: this.ports.now(),
    };
    if (input.userAgent?.trim()) meta.userAgent = input.userAgent.trim();
    // Save only after a successful download. Otherwise each retry would leave another empty entry.
    const { text, patch } = await this.download(meta, !input.name?.trim());
    const saved = { ...meta, ...patch };
    await this.store.setSource(meta.id, text);
    await this.store.saveProfile(saved);
    await this.activateIfFirst(meta.id);
    return saved;
  }

  async addLocal(input: { name: string; text: string }): Promise<LocalImport> {
    const name = input.name.trim();
    const backup = parseSwitchyBackup(input.text);
    if (backup && !backup.value.length) throw unreadable(backup.diagnostics);
    const several = backup && backup.value.length > 1;
    const sources = (backup?.value ?? [{ name: '', text: input.text }]).map((source) => ({
      text: source.text,
      name: (several && name ? `${name} · ${source.name}` : name || source.name) || undefined,
      format: parseProfile(source.text).format,
    }));
    const added: ProfileMeta[] = [];
    for (const source of sources) {
      const meta: ProfileMeta = {
        id: newId(),
        name: source.name ?? msg('profile.localDefault'),
        kind: 'local',
        createdAt: this.ports.now(),
        updatedAt: this.ports.now(),
        format: source.format,
      };
      await this.store.setSource(meta.id, source.text);
      await this.store.saveProfile(meta);
      added.push(meta);
    }
    const [first, ...others] = added as LocalImport['added'];
    await this.activateIfFirst(first.id);
    return {
      added: [first, ...others],
      notConverted: backup?.diagnostics.map((item) => item.message) ?? [],
    };
  }

  /** Fetch and check a subscription without changing stored data. */
  private async download(
    meta: ProfileMeta,
    adoptName = false,
  ): Promise<{ text: string; patch: Partial<ProfileMeta> }> {
    const settings = await this.store.getSettings();
    const attemptAt = this.ports.now();
    try {
      const response = await this.ports.http.fetchText(meta.url ?? '', {
        userAgent: meta.userAgent ?? settings.subscriptionUserAgent,
        timeoutMs: 30_000,
        maxSize: MAX_CONFIG_CHARS,
      });
      if (response.status < 200 || response.status >= 300) {
        throw new ProfileError(msg('profile.httpStatus', { status: response.status }));
      }
      const parsed = parseProfile(response.text);
      const patch: Partial<ProfileMeta> = {
        updatedAt: this.ports.now(),
        lastAttemptAt: attemptAt,
        format: parsed.format,
        lastError: undefined,
      };
      const userinfo = parseUserinfo(response.headers['subscription-userinfo']);
      if (userinfo) patch.userinfo = userinfo;
      const interval = parseUpdateInterval(response.headers['profile-update-interval']);
      if (interval && meta.interval === DEFAULT_INTERVAL) patch.interval = interval;
      const fileName = parseContentDispositionName(response.headers['content-disposition']);
      if (adoptName && fileName) patch.name = fileName;
      return { text: response.text, patch };
    } catch (error) {
      if (error instanceof ProfileError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new ProfileError(msg('profile.downloadFailed', { error: message }));
    }
  }

  /** Update a subscription. On failure, record the error and retain the previous content. */
  async refresh(id: string): Promise<ProfileMeta> {
    const meta = await this.store.getProfile(id);
    if (!meta) throw new ProfileError(msg('profile.notFound'));
    if (meta.kind !== 'remote' || !meta.url) return meta;
    const attemptAt = this.ports.now();
    try {
      const { text, patch } = await this.download(meta);
      await this.store.setSource(id, text);
      return (await this.store.patchProfile(id, patch)) ?? meta;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.store.patchProfile(id, { lastAttemptAt: attemptAt, lastError: message });
      throw error;
    } finally {
      await this.onChanged(id);
    }
  }

  /** Periodically refresh subscriptions that are due. */
  async refreshDue(): Promise<void> {
    const now = this.ports.now();
    for (const meta of await this.store.listProfiles()) {
      if (meta.kind !== 'remote' || !meta.interval) continue;
      const last = Math.max(meta.updatedAt ?? 0, meta.lastAttemptAt ?? 0);
      if (now - last < meta.interval * 1000) continue;
      await this.refresh(meta.id).catch(() => undefined);
    }
  }

  async rename(id: string, name: string): Promise<ProfileMeta> {
    const updated = await this.store.patchProfile(id, {
      name: name.trim() || msg('profile.unnamed'),
    });
    if (!updated) throw new ProfileError(msg('profile.notFound'));
    await this.onChanged(id);
    return updated;
  }

  async saveText(id: string, text: string): Promise<ProfileMeta> {
    const meta = await this.store.getProfile(id);
    if (!meta) throw new ProfileError(msg('profile.notFound'));
    if (meta.kind !== 'local') throw new ProfileError(msg('profile.readOnly'));
    const parsed = parseProfile(text);
    await this.store.setSource(id, text);
    const updated = await this.store.patchProfile(id, {
      updatedAt: this.ports.now(),
      format: parsed.format,
    });
    await this.onChanged(id);
    return updated ?? meta;
  }

  async remove(id: string): Promise<void> {
    const settings = await this.store.getSettings();
    await this.store.deleteProfile(id);
    if (settings.activeProfileId === id) await this.store.updateSettings({ activeProfileId: null });
    await this.onChanged(id);
  }

  async setActive(id: string | null): Promise<void> {
    if (id && !(await this.store.getProfile(id))) throw new ProfileError(msg('profile.notFound'));
    await this.store.updateSettings({ activeProfileId: id });
    await this.onChanged(id ?? 'default');
  }

  private async activateIfFirst(id: string): Promise<void> {
    const settings = await this.store.getSettings();
    if (!settings.activeProfileId) await this.setActive(id);
    else await this.onChanged(id);
  }
}
