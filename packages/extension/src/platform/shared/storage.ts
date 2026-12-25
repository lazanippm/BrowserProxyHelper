import { browser } from 'wxt/browser';
import type { BlobStore, KeyValueArea, LockPort, StorageChange } from '../ports.ts';
import { msg } from '../../i18n/messages.ts';

/** Adapters for storage.local and storage.session. */
export function storageArea(area: 'local' | 'session'): KeyValueArea {
  const store = browser.storage[area];
  return {
    async get<T>(key: string) {
      const result = await store.get(key);
      return result[key] as T | undefined;
    },
    set: (items) => store.set(items),
    remove: (keys) => store.remove(keys),
    onChanged(listener) {
      const handler = (changes: Record<string, StorageChange>, areaName: string) => {
        if (areaName === area) listener(changes);
      };
      browser.storage.onChanged.addListener(handler);
      return () => browser.storage.onChanged.removeListener(handler);
    },
  };
}

const DB_NAME = 'proxyhelper';
const STORE = 'blobs';
const KEY_MAX = String.fromCharCode(0xffff);
let database: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(msg('storage.indexedDb')));
  });
  return database;
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const request = action(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(msg('storage.indexedDbFailed')));
  });
}

/** IndexedDB key-value storage for large objects. */
export const indexedDbBlobs: BlobStore = {
  get: <T>(key: string) => run('readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
  set: async (key, value) => {
    await run('readwrite', (s) => s.put(value, key));
  },
  delete: async (key) => {
    await run('readwrite', (s) => s.delete(key));
  },
  keys: async (prefix = '') => {
    const range = prefix ? IDBKeyRange.bound(prefix, prefix + KEY_MAX) : undefined;
    const keys = await run('readonly', (s) => s.getAllKeys(range));
    return keys.map(String);
  },
};

/** Serialize writes from the background, popup and options page with Web Locks or a process-local queue as fallback. */
export function createLocks(): LockPort {
  const queues = new Map<string, Promise<unknown>>();
  return {
    withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
      if (typeof navigator !== 'undefined' && navigator.locks) {
        return navigator.locks.request(name, task);
      }
      const previous = queues.get(name) ?? Promise.resolve();
      const next = previous.then(task, task);
      queues.set(
        name,
        next.catch(() => undefined),
      );
      return next;
    },
  };
}
