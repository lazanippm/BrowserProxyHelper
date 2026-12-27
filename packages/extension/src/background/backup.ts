/** Save everything the user entered to a file, restore it, and take the last restore back (ADR-024). */
import type { PlatformPorts } from '../platform/ports.ts';
import { readBackup, summarizeBackup, writeBackup } from '../storage/backup.ts';
import type { Store } from '../storage/store.ts';

/** How long the replaced data stays available. */
export const UNDO_MS = 24 * 3600 * 1000;

export class BackupService {
  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly onChanged: () => Promise<void>,
  ) {}

  async create(): Promise<string> {
    const { data, sources } = await this.store.readUserData();
    const text = writeBackup({ createdAt: this.ports.now(), data, sources });
    // Do not offer a backup that this version cannot restore.
    readBackup(text);
    return text;
  }

  /** Describe a file without changing anything. */
  inspect(text: string) {
    return summarizeBackup(readBackup(text));
  }

  async restore(text: string): Promise<void> {
    const { data, sources } = readBackup(text);
    const { profiles } = data;
    // New IDs keep the replaced profiles and their downloaded lists untouched until the undo period ends.
    const ids = new Map(profiles.map(({ id }) => [id, crypto.randomUUID() as string]));
    const rekey = <T>(byProfile: Record<string, T>) =>
      Object.fromEntries(
        Object.entries(byProfile).map(([key, value]) => [ids.get(key) ?? key, value]),
      );
    const { activeProfileId } = data.settings;
    await this.store.replaceUserData(
      {
        settings: {
          ...data.settings,
          ...(activeProfileId ? { activeProfileId: ids.get(activeProfileId)! } : {}),
        },
        profiles: profiles.map((profile) => ({ ...profile, id: ids.get(profile.id)! })),
        overlay: data.overlay.manualRuleBindings
          ? { ...data.overlay, manualRuleBindings: rekey(data.overlay.manualRuleBindings) }
          : data.overlay,
        selections: rekey(data.selections),
        manualNames: rekey(data.manualNames),
      },
      Object.fromEntries(
        profiles.flatMap(({ id }) =>
          Object.hasOwn(sources, id) ? [[ids.get(id)!, sources[id]!]] : [],
        ),
      ),
      this.ports.now(),
    );
    await this.onChanged();
  }

  /** Time of the last restore while it can still be undone. */
  async undoable(): Promise<{ at: number } | null> {
    const previous = await this.store.getReplaced();
    return previous && this.ports.now() - previous.at < UNDO_MS ? { at: previous.at } : null;
  }

  async undo(): Promise<void> {
    await this.store.undoReplace(this.ports.now() - UNDO_MS);
    await this.onChanged();
  }

  /** Old data can hold credentials, so do not keep it longer than announced. */
  async expire(): Promise<void> {
    await this.store.expireReplaced(this.ports.now() - UNDO_MS);
  }
}
