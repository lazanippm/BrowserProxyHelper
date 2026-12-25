/**
 * Profiles and subscriptions (ARCHITECTURE §7, ProfileService and SubscriptionService).
 * Preserve the original subscription text (ADR-003) and keep the last copy if a download fails.
 */
import {
  MAX_CONFIG_CHARS,
  parseContentDispositionName,
  parseSubscription,
  parseUpdateInterval,
  parseUserinfo,
  type Diagnostic,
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
    if (!/^https?:\/\//i.test(url)) throw new ProfileError(msg('profile.badUrl'));
    const meta: ProfileMeta = {
      id: newId(),
      name: input.name?.trim() || new URL(url).hostname,
      kind: 'remote',
      url,
      interval: input.interval ?? DEFAULT_INTERVAL,
      createdAt: this.ports.now(),
    };
    if (input.userAgent?.trim()) meta.userAgent = input.userAgent.trim();
    await this.store.saveProfile(meta);
    const updated = await this.refresh(meta.id, !input.name?.trim());
    await this.activateIfFirst(meta.id);
    return updated;
  }

  async addLocal(input: { name: string; text: string }): Promise<ProfileMeta> {
    const parsed = parseSubscription(input.text);
    const fatal = parsed.diagnostics.find((d) => d.level === 'error');
    if (fatal && !parsed.value.config && !parsed.value.proxies.length) {
      throw new ProfileError(fatal.message, parsed.diagnostics);
    }
    const meta: ProfileMeta = {
      id: newId(),
      name: input.name.trim() || msg('profile.localDefault'),
      kind: 'local',
      createdAt: this.ports.now(),
      updatedAt: this.ports.now(),
      format: parsed.value.format,
    };
    await this.store.setSource(meta.id, input.text);
    await this.store.saveProfile(meta);
    await this.activateIfFirst(meta.id);
    return meta;
  }

  /** Download a subscription. On failure, record the error and retain the previous content. */
  async refresh(id: string, adoptName = false): Promise<ProfileMeta> {
    const meta = await this.store.getProfile(id);
    if (!meta) throw new ProfileError(msg('profile.notFound'));
    if (meta.kind !== 'remote' || !meta.url) return meta;
    const settings = await this.store.getSettings();
    const attemptAt = this.ports.now();
    try {
      const response = await this.ports.http.fetchText(meta.url, {
        userAgent: meta.userAgent ?? settings.subscriptionUserAgent,
        timeoutMs: 30_000,
        maxChars: MAX_CONFIG_CHARS,
      });
      if (response.status < 200 || response.status >= 300) {
        throw new ProfileError(msg('profile.httpStatus', { status: response.status }));
      }
      const parsed = parseSubscription(response.text);
      const fatal = parsed.diagnostics.find((d) => d.level === 'error');
      if (fatal && !parsed.value.config && !parsed.value.proxies.length) {
        throw new ProfileError(fatal.message, parsed.diagnostics);
      }
      await this.store.setSource(id, response.text);
      const patch: Partial<ProfileMeta> = {
        updatedAt: this.ports.now(),
        lastAttemptAt: attemptAt,
        format: parsed.value.format,
        lastError: undefined,
      };
      const userinfo = parseUserinfo(response.headers['subscription-userinfo']);
      if (userinfo) patch.userinfo = userinfo;
      const interval = parseUpdateInterval(response.headers['profile-update-interval']);
      if (interval && meta.interval === DEFAULT_INTERVAL) patch.interval = interval;
      const fileName = parseContentDispositionName(response.headers['content-disposition']);
      if (adoptName && fileName) patch.name = fileName;
      const updated = await this.store.patchProfile(id, patch);
      await this.onChanged(id);
      return updated ?? meta;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.store.patchProfile(id, { lastAttemptAt: attemptAt, lastError: message });
      await this.onChanged(id);
      throw error instanceof ProfileError
        ? error
        : new ProfileError(msg('profile.downloadFailed', { error: message }));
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
    const parsed = parseSubscription(text);
    await this.store.setSource(id, text);
    const updated = await this.store.patchProfile(id, {
      updatedAt: this.ports.now(),
      format: parsed.value.format,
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
  }
}
