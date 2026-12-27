/**
 * Run migrations in version order. Give each step a single purpose and its own test (ARCHITECTURE §8).
 */
import type { KeyValueArea } from '../platform/ports.ts';
import { KEYS, STORAGE_VERSION } from './schema.ts';
import { msg } from '../i18n/messages.ts';

type Migration = (local: KeyValueArea) => Promise<void>;

/** Migration i upgrades version i to i + 1. Version 0 represents a fresh install. */
const MIGRATIONS: Migration[] = [
  // Version 0 to 1 creates the initial schema without moving data.
  () => Promise.resolve(),
  // Version 2 remembers manual rule bindings lazily when a profile changes its aliases.
  () => Promise.resolve(),
];

export async function migrate(local: KeyValueArea): Promise<void> {
  const current = (await local.get<number>(KEYS.schema)) ?? 0;
  if (current > STORAGE_VERSION) {
    throw new Error(msg('storage.tooNew', { current, supported: STORAGE_VERSION }));
  }
  for (let version = current; version < STORAGE_VERSION; version++) {
    const step = MIGRATIONS[version];
    if (!step) throw new Error(msg('storage.noMigration', { version }));
    await step(local);
    await local.set({ [KEYS.schema]: version + 1 });
  }
}
