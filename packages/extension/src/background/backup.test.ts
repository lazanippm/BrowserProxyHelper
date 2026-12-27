import { compileRouting, createRuntime, DEFAULT_BLACKHOLE, resolveConfig } from '@proxyhelper/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlobStore, KeyValueArea, PlatformPorts } from '../platform/ports.ts';
import { readBackup } from '../storage/backup.ts';
import { DEFAULT_SETTINGS, KEYS } from '../storage/schema.ts';
import { Store } from '../storage/store.ts';
import { BackupService, UNDO_MS } from './backup.ts';

const SOURCE =
  'proxies: [{ name: A, type: http, server: a.example, port: 1, password: fictional }]';

function browserStorage() {
  const area = (data: Map<string, unknown>): KeyValueArea => ({
    get: <T>(key: string) => Promise.resolve(structuredClone(data.get(key)) as T | undefined),
    set: (items) => {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    remove: () => Promise.resolve(),
    onChanged: () => () => undefined,
  });
  const blobs = new Map<string, unknown>();
  const held = new Set<string>();
  const time = { now: 1_800_000_000_000 };
  const ports = {
    local: area(new Map()),
    session: area(new Map()),
    blobs: {
      get: (key: string) => Promise.resolve(blobs.get(key)),
      set: (key: string, value: unknown) => Promise.resolve(void blobs.set(key, value)),
      delete: (key: string) => Promise.resolve(void blobs.delete(key)),
      keys: (prefix = '') => Promise.resolve([...blobs.keys()].filter((k) => k.startsWith(prefix))),
    } as BlobStore,
    locks: {
      withLock: async <T>(name: string, task: () => Promise<T>) => {
        // Web Locks are not reentrant. Taking one twice would hang the extension.
        if (held.has(name)) throw new Error(`Deadlock on ${name}`);
        held.add(name);
        try {
          return await task();
        } finally {
          held.delete(name);
        }
      },
    },
    now: () => time.now,
  } as unknown as PlatformPorts;
  const store = new Store(ports);
  return {
    ports,
    store,
    blobs,
    time,
    backup: new BackupService(ports, store, () => Promise.resolve()),
  };
}

type Browser = ReturnType<typeof browserStorage>;

it('upgrades storage v1 once without rewriting existing manual choices or rules', async () => {
  const { ports, store } = browserStorage();
  const overlay = { rules: ['DOMAIN,work.example,Desk'] };
  const aliases = { default: { Desk: 'Desk' } };
  await ports.local.set({ [KEYS.schema]: 1, [KEYS.overlay]: overlay, [KEYS.manualNames]: aliases });
  await store.init();
  expect(await ports.local.get(KEYS.schema)).toBe(2);
  const writes = vi.spyOn(ports.local, 'set');
  await new Store(ports).init();
  expect(writes).not.toHaveBeenCalled();
  expect(await store.getOverlay()).toEqual(overlay);
  expect(await ports.local.get(KEYS.manualNames)).toEqual(aliases);
});

async function fill({ store }: Browser, name: string) {
  const id = `id-${name}`;
  await store.setSource(id, SOURCE);
  await store.saveProfile({
    id,
    name,
    kind: 'remote',
    url: `https://${name}.example/sub?token=fictional`,
    interval: 3600,
    createdAt: 1,
    lastError: 'HTTP 500',
  });
  await store.updateSettings({ activeProfileId: id, mode: 'global', bypass: ['*.lan'] });
  await store.updateOverlay(() => ({
    proxies: [
      { name: 'Desk', type: 'http', server: 'desk.example', port: 8080, extra: { a: [1] } },
    ],
    rules: ['# Work', 'DOMAIN-SUFFIX,work.example,Desk'],
    siteRules: [{ domain: 'site.example', action: 'direct' }],
  }));
  await store.setSelection(id, 'PROXY', 'Desk');
  await store.setSelection('default', 'PROXY', 'Auto');
  await store.followManualNames(id, { Desk: 'Desk (manual)' });
}

let old: Browser;
let fresh: Browser;
beforeEach(async () => {
  old = browserStorage();
  fresh = browserStorage();
  await fill(old, 'home');
});

describe('Backup and restore', () => {
  it('applies the restored block and lets Undo recover only the original session overrides', async () => {
    const site = 'policy.test';
    const route = async () => {
      const { value: config } = resolveConfig({
        config: { rules: ['MATCH,REJECT'] },
        platform: 'firefox',
        overlay: await fresh.store.getRoutingOverlay(),
      });
      const { table } = compileRouting({
        config,
        mode: 'rule',
        state: { selected: {}, health: {} },
        ruleSets: {},
      });
      return createRuntime().route(table, `https://${site}/`, site);
    };
    await old.store.setSiteRule(site, 'reject', false);
    await old.store.updateSettings({ mode: 'rule' });
    await fresh.store.setSiteRule(site, 'direct', true);
    await fresh.store.setSiteRule('temporary.test', 'proxy', true);
    expect(await route()).toBe('DIRECT');
    await fresh.backup.restore(await old.backup.create());
    expect(await route()).toBe(DEFAULT_BLACKHOLE);
    expect((await fresh.store.getSiteRules()).filter((rule) => rule.temporary)).toEqual([]);
    expect(await fresh.backup.create()).not.toContain('temporary.test');
    expect(JSON.stringify(await fresh.store.getReplaced())).not.toContain('temporary.test');

    await fresh.store.setSiteRule('later.test', 'direct', true);
    await fresh.backup.undo();
    expect(await route()).toBe('DIRECT');
    expect(await fresh.store.getSiteRules()).toEqual([
      { domain: 'temporary.test', action: 'proxy', temporary: true },
      { domain: site, action: 'direct', temporary: true },
    ]);
  });

  it('cannot revive a session rule after the browser closes', async () => {
    await fresh.store.setSiteRule('private.test', 'direct', true);
    await fresh.backup.restore(await old.backup.create());
    Object.assign(fresh.ports.session, browserStorage().ports.session);
    await fresh.store.setSiteRule('later.test', 'direct', true);
    await fresh.backup.undo();
    expect(await fresh.store.getSiteRules()).toEqual([]);
  });

  it('keeps existing routes and the previous undo point when the local write fails', async () => {
    const text = await old.backup.create();
    await fresh.store.setSiteRule('before.test', 'direct', true);
    await fresh.backup.restore(text);
    await fresh.store.setSiteRule('working.test', 'reject', true);
    const before = await fresh.store.getSiteRules();
    const sources = [...fresh.blobs.keys()];
    vi.spyOn(fresh.ports.local, 'set').mockRejectedValueOnce(new Error('Quota'));
    await expect(fresh.backup.restore(text)).rejects.toThrow('Quota');
    expect(await fresh.store.getSiteRules()).toEqual(before);
    expect([...fresh.blobs.keys()]).toEqual(sources);
    await fresh.backup.undo();
    expect(await fresh.store.getSiteRules()).toEqual([
      { domain: 'before.test', action: 'direct', temporary: true },
    ]);
  });

  it('expires Undo even before the scheduled cleanup runs', async () => {
    await fill(fresh, 'work');
    await fresh.backup.restore(await old.backup.create());
    await fresh.store.setSiteRule('current.test', 'reject', true);
    const current = await fresh.store.readUserData();
    const rules = await fresh.store.getSiteRules();
    fresh.time.now += UNDO_MS;
    expect(await fresh.backup.undoable()).toBeNull();
    await fresh.backup.undo();
    expect(await fresh.store.readUserData()).toEqual(current);
    expect(await fresh.store.getSiteRules()).toEqual(rules);
    expect(await fresh.store.getReplaced()).toBeNull();
    expect(fresh.blobs.has('source:id-work')).toBe(false);
  });

  it('rejects missing or unreadable profile sources before preview or replacement', async () => {
    await fill(fresh, 'work');
    const valid = await old.backup.create();
    await fresh.backup.restore(valid);
    const current = await fresh.store.readUserData();
    const previous = await fresh.store.getReplaced();
    const file = JSON.parse(valid) as Record<string, unknown>;
    const broken = [
      {},
      { 'id-home': '' },
      { 'id-home': '<html>Sign in</html>' },
      { 'id-home': 'proxies: expired' },
    ];
    for (const sources of broken) {
      const text = JSON.stringify({
        ...file,
        profiles: [{ id: 'id-home', name: 'home', createdAt: 1, kind: 'local' }],
        sources,
      });
      expect(() => fresh.backup.inspect(text)).toThrow(/sources\.id-home/);
      await expect(fresh.backup.restore(text)).rejects.toThrow(/sources\.id-home/);
    }
    expect(() => fresh.backup.inspect(JSON.stringify({ ...file, sources: {} }))).toThrow(
      /sources\.id-home/,
    );
    const remote = JSON.stringify({ ...file, sources: { 'id-home': 'proxies: expired' } });
    await expect(fresh.backup.restore(remote)).rejects.toThrow(/sources\.id-home/);
    expect(await fresh.store.readUserData()).toEqual(current);
    expect(await fresh.store.getReplaced()).toEqual(previous);
    await fresh.backup.undo();
    expect(await fresh.store.getSource('id-work')).toEqual(SOURCE);
  });

  it('checks inactive local sources before offering a backup', async () => {
    await old.store.saveProfile({ id: 'offline', name: 'Offline', createdAt: 1, kind: 'local' });
    await expect(old.backup.create()).rejects.toThrow(/sources\.offline/);
    await old.store.setSource('offline', 'rules: ["MATCH,REJECT"]');
    await fresh.backup.restore(await old.backup.create());
    const local = (await fresh.store.listProfiles()).find((p) => p.kind === 'local');
    expect(await fresh.store.getSource(local!.id)).toBe('rules: ["MATCH,REJECT"]');
  });

  it('allows an empty geodata address in legacy files and writes a restorable default', async () => {
    await old.store.updateSettings({ ...DEFAULT_SETTINGS, geodataBase: '' });
    const text = await old.backup.create();
    expect(readBackup(text).data.settings).toEqual(DEFAULT_SETTINGS);
    const legacy = JSON.stringify({
      ...(JSON.parse(text) as object),
      version: 1,
      settings: { ...DEFAULT_SETTINGS, geodataBase: '  ' },
    });
    await fresh.backup.restore(legacy);
    expect(await fresh.store.getSettings()).toEqual(DEFAULT_SETTINGS);
    expect(readBackup(await fresh.backup.create()).data.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('brings everything the user entered to another browser', async () => {
    await fresh.backup.restore(await old.backup.create());
    const [profile] = await fresh.store.listProfiles();
    expect(profile).toEqual({
      id: expect.any(String) as string,
      name: 'home',
      kind: 'remote',
      url: 'https://home.example/sub?token=fictional',
      interval: 3600,
      createdAt: 1,
    });
    expect(await fresh.store.getSource(profile!.id)).toBe(SOURCE);
    expect(await fresh.store.getSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      activeProfileId: profile!.id,
      mode: 'global',
      bypass: ['*.lan'],
    });
    expect(await fresh.store.getOverlay()).toEqual(await old.store.getOverlay());
    expect(await fresh.store.getSelections(profile!.id)).toEqual({ PROXY: 'Desk' });
    expect(await fresh.store.getSelections('default')).toEqual({ PROXY: 'Auto' });
    // Without this the next subscription update could read the selection as another server.
    const { data } = await fresh.store.readUserData();
    expect(data.manualNames).toEqual({ [profile!.id]: { Desk: 'Desk (manual)' } });
  });

  it('describes a file without changing anything', async () => {
    const text = await old.backup.create();
    await fill(fresh, 'work');
    expect(fresh.backup.inspect(text)).toEqual({
      createdAt: old.time.now,
      profiles: ['home'],
      proxies: 1,
      rules: 1,
      siteRules: 1,
    });
    expect((await fresh.store.listProfiles()).map((p) => p.name)).toEqual(['work']);
    expect(await fresh.backup.undoable()).toBeNull();
  });

  it('returns to the earlier data, including downloaded lists', async () => {
    await fill(fresh, 'work');
    await fresh.store.blobs.set('proxyset:id-work:nodes', { fetchedAt: 1, content: [] });
    const before = await fresh.store.readUserData();
    await fresh.backup.restore(await old.backup.create());
    expect(await fresh.backup.undoable()).toEqual({ at: fresh.time.now });

    await fresh.backup.undo();
    expect(await fresh.store.readUserData()).toEqual(before);
    expect([...fresh.blobs.keys()].sort()).toEqual(['proxyset:id-work:nodes', 'source:id-work']);
    expect(await fresh.backup.undoable()).toBeNull();
  });

  it('restores a backup of the same browser and can still undo it', async () => {
    const text = await old.backup.create();
    await old.store.updateOverlay(() => ({}));
    await old.backup.restore(text);
    expect((await old.store.getOverlay()).proxies).toHaveLength(1);
    await old.backup.undo();
    expect(await old.store.getOverlay()).toEqual({});
    expect(await old.store.getSource('id-home')).toBe(SOURCE);
  });

  it('forgets the replaced data after a day and at the next restore', async () => {
    await fill(fresh, 'work');
    const text = await old.backup.create();
    await fresh.backup.restore(text);
    fresh.time.now += UNDO_MS - 1;
    await fresh.backup.expire();
    expect(fresh.blobs.has('source:id-work')).toBe(true);
    fresh.time.now += 1;
    await fresh.backup.expire();
    expect(fresh.blobs.has('source:id-work')).toBe(false);
    expect(await fresh.store.getReplaced()).toBeNull();

    await fresh.backup.restore(text);
    await fresh.backup.restore(text);
    // One text in use and one kept for undo.
    expect(fresh.blobs.size).toBe(2);
  });

  it('refuses files that are not a complete backup and leaves the data alone', async () => {
    await fill(fresh, 'work');
    const before = await fresh.store.readUserData();
    const good = JSON.parse(await old.backup.create()) as Record<string, unknown>;
    const broken: Array<[RegExp, unknown]> = [
      [/not a ProxyHelper backup/, 'proxies: []'],
      [/not a ProxyHelper backup/, []],
      [/not a ProxyHelper backup/, { ...good, app: 'Other' }],
      [/newer version/, { ...good, version: 3 }],
      [/createdAt/, { ...good, createdAt: 'yesterday' }],
      [/settings\.mode/, { ...good, settings: { mode: 'fast' } }],
      [/settings\.webrtc/, { ...good, settings: { webrtc: { policy: 'none' } } }],
      [/settings\.geodataBase/, { ...good, settings: { geodataBase: 'file:///etc' } }],
      [/settings\.activeProfileId/, { ...good, settings: { activeProfileId: 'gone' } }],
      [
        /profiles\[0\]/,
        { ...good, profiles: [{ id: 'x', name: 'X', kind: 'remote', createdAt: 1 }] },
      ],
      [
        /profiles\[0\]/,
        { ...good, profiles: [{ id: 'default', name: 'X', kind: 'local', createdAt: 1 }] },
      ],
      [/overlay/, { ...good, overlay: { rules: ['MATCH,DIRECT\nMATCH,PROXY'] } }],
      [/overlay/, { ...good, overlay: { manualRuleBindings: { missing: { rule: 'Desk' } } } }],
      [/overlay/, { ...good, overlay: { siteRules: [{ domain: 'a.example', action: 'allow' }] } }],
      [
        /overlay\.proxies/,
        { ...good, overlay: { proxies: [1, 2].map(() => ({ name: 'A', type: 'http' })) } },
      ],
      [/sources/, { ...good, sources: { x: 1 } }],
      [/selections/, { ...good, selections: null }],
    ];
    for (const [reason, file] of broken) {
      const text = typeof file === 'string' ? file : JSON.stringify(file);
      await expect(fresh.backup.restore(text), text.slice(0, 80)).rejects.toThrow(reason);
    }
    expect(await fresh.store.readUserData()).toEqual(before);
    expect(await fresh.backup.undoable()).toBeNull();
  });

  it('keeps no unknown fields and does not touch object prototypes', async () => {
    const good = JSON.parse(await old.backup.create()) as Record<string, object>;
    const text = JSON.stringify({
      ...good,
      settings: { ...good.settings, unknown: true },
      selections: {},
    }).replace('"selections":{}', '"selections":{"__proto__":{"polluted":"yes"}}');
    const { data } = readBackup(text);
    expect(data.settings).not.toHaveProperty('unknown');
    await fresh.backup.restore(text);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
