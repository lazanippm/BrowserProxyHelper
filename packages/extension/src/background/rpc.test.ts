import { createRuntime, DEFAULT_BLACKHOLE, type ProxyBase } from '@proxyhelper/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RpcHandlers } from '../messaging/server.ts';
import type { Credential, KeyValueArea, PlatformPorts, RequestEvent } from '../platform/ports.ts';
import { Store } from '../storage/store.ts';
import { Engine } from './engine.ts';
import { HealthService } from './health.ts';
import { ProfileService } from './profiles.ts';
import { ProviderService } from './providers.ts';
import { RequestLog } from './request-log.ts';
import { ProxyAuthTracker } from './proxy-auth.ts';
import { createHandlers, type Services } from './rpc.ts';
import { toggleSiteRule } from './site.ts';

const PROFILE = `
proxies:
  - { name: Work, type: http, server: work.example, port: 80, password: fictional }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Work, DIRECT] }
rules: ['MATCH,PROXY']
`;
const LINKS = 'http://one.example:1#One\nvless://x@two.example:2#Two';
const SUBSCRIPTION = 'https://sub.example/demo';

function memoryArea(): KeyValueArea {
  const data = new Map<string, unknown>();
  return {
    get: <T>(key: string) => Promise.resolve(structuredClone(data.get(key)) as T | undefined),
    set: (items) => {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    remove: () => Promise.resolve(),
    onChanged: () => () => undefined,
  };
}

/** Run the real services against in-memory storage and canned downloads. */
function setup(proxy: Partial<PlatformPorts['proxy']> = {}) {
  const access = { granted: true };
  const tab = { id: 1, url: 'https://www.site.example/', incognito: false };
  const blobs = new Map<string, unknown>();
  const responses = new Map<string, { status: number; text: string }>();
  let locked: Promise<unknown> = Promise.resolve();
  let credentials: ReadonlyMap<string, Credential> = new Map();
  let observe: (event: RequestEvent) => void = () => undefined;
  const ports = {
    platform: 'chromium',
    local: memoryArea(),
    session: memoryArea(),
    blobs: {
      get: (key: string) => Promise.resolve(blobs.get(key)),
      set: (key: string, value: unknown) => Promise.resolve(void blobs.set(key, value)),
      delete: (key: string) => Promise.resolve(void blobs.delete(key)),
      keys: (prefix = '') => Promise.resolve([...blobs.keys()].filter((k) => k.startsWith(prefix))),
    },
    locks: {
      withLock: <T>(_: string, task: () => Promise<T>) => {
        const next = locked.then(task, task);
        locked = next.catch(() => undefined);
        return next;
      },
    },
    proxy: {
      apply: () => Promise.resolve(),
      release: () => Promise.resolve(),
      getControl: () => Promise.resolve('controlled_by_this_extension'),
      setIncognito: () => Promise.resolve(true),
      ...proxy,
    },
    siteAccess: { granted: () => Promise.resolve(access.granted) },
    auth: {
      setCredentials: (next: ReadonlyMap<string, Credential>) => void (credentials = next),
    },
    tabs: { activeTab: () => Promise.resolve(tab) },
    http: {
      fetchText: (url: string) =>
        Promise.resolve({ headers: {}, ...(responses.get(url) ?? { status: 404, text: '' }) }),
      probe: () => Promise.resolve({ ok: true, status: 204, ms: 12 }),
    },
    requests: {
      onRequest: (listener: typeof observe) => {
        observe = listener;
        return () => undefined;
      },
    },
    broadcast: () => undefined,
    now: () => 1_700_000_000_000,
  } as unknown as PlatformPorts;
  const store = new Store(ports);
  const providers = new ProviderService(ports, store, () => undefined);
  const engine = new Engine(ports, store, providers);
  const profiles = new ProfileService(
    ports,
    store,
    async () => void (await engine.request('test')),
  );
  const health = new HealthService(ports, store, engine);
  const authTracker = new ProxyAuthTracker(ports.session, () => ports.now());
  const requestLog = new RequestLog(ports, engine, authTracker);
  /** Report a request of the active tab, which failed if there is an error. */
  let time = 0;
  const report = (event: Partial<RequestEvent>) =>
    observe({
      requestId: String((time += 10)),
      tabId: tab.id,
      url: tab.url,
      method: 'GET',
      type: 'script',
      time,
      outcome: 'completed',
      ...event,
    });
  const request = (url: string, error?: string, type = 'script') =>
    report({ url, type, ...(error ? { outcome: 'error', error } : { statusCode: 200 }) });
  const handlers = createHandlers({
    ports,
    store,
    engine,
    providers,
    profiles,
    health,
    requestLog,
    authTracker,
  } as unknown as Services);
  return {
    handlers,
    ports,
    store,
    engine,
    responses,
    credentials: () => credentials,
    authTracker,
    access,
    tab,
    report,
    request,
  };
}

describe('Temporary site rules', () => {
  const siteOf = async (from: ReturnType<typeof setup>) => {
    const { siteRule, temporary, explanation } = await from.handlers.getSite();
    return [siteRule, temporary, explanation?.origin, explanation?.target];
  };

  it('route like other site rules, stay out of saved data and end with the session', async () => {
    const setupResult = setup();
    const { handlers, ports, store, engine } = setupResult;
    await handlers.addLocalProfile({ name: 'Local', text: PROFILE });
    await handlers.setSiteRule({
      domain: 'www.site.example',
      action: 'direct',
      temporary: true,
    });
    expect(await siteOf(setupResult)).toEqual(['direct', true, 'site', 'DIRECT']);
    expect(await handlers.getSiteRules()).toEqual([
      { domain: 'site.example', action: 'direct', temporary: true },
    ]);
    expect(JSON.stringify(await store.getOverlay())).not.toContain('site.example');
    const { text } = await handlers.exportConfig({
      id: (await handlers.getStatus()).profile.id,
      includeOverlay: true,
      redact: false,
    });
    expect(text).not.toContain('site.example');

    // The other overlay writers must not save it either.
    await handlers.saveManualProxy({ proxy: desk });
    await handlers.saveManualProxy({ proxy: { ...desk, name: 'Home' }, replaces: 'Desk' });
    await handlers.saveCustomRules({ rules: ['DOMAIN,a.example,DIRECT'] });
    expect(await store.getOverlay()).not.toHaveProperty('siteRules');
    expect(await siteOf(setupResult)).toEqual(['direct', true, 'site', 'DIRECT']);

    // The browser clears session storage when it closes.
    Object.assign(ports.session, memoryArea());
    await engine.request('startup');
    expect(await siteOf(setupResult)).toEqual([null, false, 'config', 'PROXY']);
  });

  it('a site has one rule, which can become permanent or temporary', async () => {
    const { handlers, store } = setup();
    const rules = () => handlers.getSiteRules();
    const domain = 'site.example';
    await handlers.setSiteRule({ domain: 'other.example', action: 'reject' });
    await handlers.setSiteRule({ domain, action: 'proxy' });
    await handlers.setSiteRule({ domain, action: 'direct', temporary: true });
    const other = { domain: 'other.example', action: 'reject', temporary: false };
    expect(await rules()).toEqual([{ domain, action: 'direct', temporary: true }, other]);
    expect((await store.getOverlay()).siteRules).toEqual([
      { domain: 'other.example', action: 'reject' },
    ]);
    await handlers.setSiteRule({ domain, action: 'direct', temporary: false });
    expect(await rules()).toEqual([{ domain, action: 'direct', temporary: false }, other]);
    await handlers.setSiteRule({ domain, action: 'direct', temporary: true });
    await handlers.setSiteRule({ domain, action: null });
    expect(await rules()).toEqual([other]);
  });

  it('suggests a temporary rule in a private window until the site has a rule', async () => {
    const { handlers, tab } = setup();
    const suggested = async () => (await handlers.getSite()).temporary;
    expect(await suggested()).toBe(false);
    tab.incognito = true;
    expect(await suggested()).toBe(true);
    await handlers.setSiteRule({ domain: 'site.example', action: 'direct' });
    expect(await suggested()).toBe(false);
  });

  it('shortcuts keep the duration of a rule and make new ones temporary in private windows', async () => {
    const { store, engine } = setup();
    const url = 'https://www.site.example/';
    const toggle = (action: 'proxy' | 'direct', incognito: boolean) =>
      toggleSiteRule(store, engine, { url, incognito }, action);
    const domain = 'site.example';
    await toggle('proxy', true);
    expect(await store.getSiteRules()).toEqual([{ domain, action: 'proxy', temporary: true }]);
    await toggle('direct', false);
    expect(await store.getSiteRules()).toEqual([{ domain, action: 'direct', temporary: true }]);
    await toggle('direct', false);
    expect(await store.getSiteRules()).toEqual([]);
    await toggle('direct', false);
    await toggle('proxy', true);
    expect(await store.getSiteRules()).toEqual([{ domain, action: 'proxy', temporary: false }]);
  });
});

describe('Proxies with one address and several logins', () => {
  const node = (name: string, username: string) =>
    `  - { name: ${name}, type: http, server: gate.example, port: 7000, username: ${username}, password: fictional }`;
  const GATE = `
proxies:
${node('One', 'demo-1')}
${node('Two', 'demo-2')}
${node('Three', 'demo-3')}
proxy-groups:
  - { name: PROXY, type: select, proxies: [One, Two, Three] }
  - { name: Other, type: select, proxies: [One, Three] }
`;
  const user = ({ credentials }: ReturnType<typeof setup>) =>
    credentials().get('gate.example:7000')?.username;
  const warnings = async ({ engine }: ReturnType<typeof setup>) =>
    (await engine.state()).diagnostics.filter((d) => d.code === 'proxy.shared-login');

  it('sign in as the selected one', async () => {
    const all = setup();
    await all.handlers.addLocalProfile({ name: 'Gate', text: `${GATE}\nrules: ['MATCH,PROXY']` });
    expect(user(all)).toBe('demo-1');
    await all.handlers.selectProxy({ group: 'PROXY', proxy: 'Two' });
    expect(user(all)).toBe('demo-2');
    await all.handlers.setMode({ mode: 'global' });
    await all.handlers.selectProxy({ group: 'GLOBAL', proxy: 'Three' });
    expect(user(all)).toBe('demo-3');
    // Nobody uses the others, so there is nothing to warn about.
    expect(await warnings(all)).toEqual([]);
  });

  it('report proxies in use that cannot sign in', async () => {
    const all = setup();
    const rules = `rules: ['DOMAIN-SUFFIX,other.example,Other', 'MATCH,PROXY']`;
    await all.handlers.addLocalProfile({ name: 'Gate', text: `${GATE}\n${rules}` });
    expect(await warnings(all)).toEqual([]);
    await all.handlers.selectProxy({ group: 'Other', proxy: 'Three' });
    // The main exit keeps its login.
    expect(user(all)).toBe('demo-1');
    expect((await warnings(all)).map((d) => d.message)).toEqual([
      expect.stringMatching(/“Three” has the same address as “One”/),
    ]);
  });

  it('say when the browser keeps the login of another one', async () => {
    const all = setup();
    const { handlers, authTracker } = all;
    await handlers.addLocalProfile({ name: 'Gate', text: `${GATE}\nrules: ['MATCH,PROXY']` });
    const kept = async () => (await handlers.getStatus()).exitKeepsLogin;
    const answer = () =>
      authTracker.challenged('gate.example', 7000, all.credentials().get('gate.example:7000'));
    expect(await kept()).toBe(false);
    answer();
    expect(await kept()).toBe(false);
    await handlers.selectProxy({ group: 'PROXY', proxy: 'Two' });
    expect(await kept()).toBe(true);
    // The proxy refused the old login, so the browser asked again.
    authTracker.rejected('gate.example', 7000);
    expect(await kept()).toBe(false);
    answer();
    expect(await kept()).toBe(false);
    await handlers.selectProxy({ group: 'PROXY', proxy: 'One' });
    expect(await kept()).toBe(true);
  });
});

describe('Problems on the current page', () => {
  const RULES = `
proxies:
  - { name: Dead, type: http, server: 127.0.0.1, port: 9999 }
proxy-groups:
  - { name: PROXY, type: select, proxies: [Dead] }
rules: ['DOMAIN-SUFFIX,ads.example,REJECT', 'DOMAIN-SUFFIX,far.example,PROXY', 'MATCH,DIRECT']
`;
  const UNREACHABLE = 'net::ERR_PROXY_CONNECTION_FAILED';

  it('lists failed domains and keeps requests that a rule blocked apart', async () => {
    const { handlers, request } = setup();
    await handlers.addLocalProfile({ name: 'Rules', text: RULES });
    request('https://old.example/', 'net::ERR_CONNECTION_REFUSED');
    request('https://www.site.example/', undefined, 'main_frame');
    request('https://a.far.example/1.js', UNREACHABLE);
    request('https://b.far.example/2.js', UNREACHABLE);
    request('https://cdn.near.example/3.js', 'net::ERR_CONNECTION_REFUSED');
    request('https://cancelled.example/', 'net::ERR_ABORTED');
    request('https://x.ads.example/ad.js', UNREACHABLE);

    const site = await handlers.getSite();
    expect(site).toMatchObject({ requests: 6, failures: 3, blocked: 1 });
    // A blocked advert does not need the user's attention.
    expect(site.lastFailure).toMatchObject({ page: false, hint: { key: 'proxy-unreachable' } });
    expect(site.problems.map((p) => [p.domain, p.failures, p.blocked, p.route.target])).toEqual([
      ['far.example', 2, 0, 'PROXY'],
      ['near.example', 1, 0, 'DIRECT'],
      ['ads.example', 0, 1, 'REJECT'],
    ]);
    expect(site.problems[0]).toMatchObject({ error: UNREACHABLE, siteRule: null });
  });

  it('explains a page that a rule blocked', async () => {
    const { handlers, request, tab } = setup();
    await handlers.addLocalProfile({ name: 'Rules', text: RULES });
    tab.url = 'https://www.ads.example/';
    request(tab.url, UNREACHABLE, 'main_frame');
    const site = await handlers.getSite();
    expect(site).toMatchObject({ failures: 0, blocked: 1 });
    expect(site.lastFailure).toMatchObject({ page: true, hint: { key: 'blocked' } });
  });

  it('shows the rule and its duration for each domain', async () => {
    const { handlers, request, tab } = setup();
    await handlers.addLocalProfile({ name: 'Rules', text: RULES });
    request('https://a.far.example/1.js', UNREACHABLE);
    const problem = async () => (await handlers.getSite()).problems[0];
    expect(await problem()).toMatchObject({ siteRule: null, temporary: false });
    tab.incognito = true;
    expect(await problem()).toMatchObject({ siteRule: null, temporary: true });
    await handlers.setSiteRule({ domain: 'far.example', action: 'direct' });
    expect(await problem()).toMatchObject({ siteRule: 'direct', temporary: false });
  });
});

describe('Profile list', () => {
  it('says that a profile is in use only once the browser uses it', async () => {
    let apply = () => Promise.resolve();
    const { handlers } = setup({ apply: () => apply() });
    await handlers.addLocalProfile({ name: 'First', text: PROFILE });
    await handlers.addLocalProfile({
      name: 'Second',
      text: PROFILE.replace('MATCH,', 'DOMAIN,a,'),
    });
    const inUse = async () => (await handlers.listProfiles()).find((p) => p.active)?.name;
    expect(await inUse()).toBe('First');

    const { id } = (await handlers.listProfiles()).find((p) => p.name === 'Second')!;
    let finish = () => undefined as void;
    let use: unknown;
    await new Promise<void>((applying) => {
      apply = () => {
        applying();
        return new Promise((resolve) => (finish = resolve));
      };
      use = handlers.setActiveProfile({ id });
    });
    const early = await Promise.race([
      inUse(),
      new Promise((resolve) => setTimeout(resolve, 20, 'no answer yet')),
    ]);
    expect(early).toBe('no answer yet');
    finish();
    await use;
    expect(await inUse()).toBe('Second');
  });
});

describe('Request log', () => {
  const FAILOVER = `
proxies:
  - { name: First, type: http, server: First.example, port: 8080 }
  - { name: Spare, type: http, server: '2001:db8::1', port: 8080 }
  - { name: Twin, type: http, server: '2001:db8::1', port: 8080 }
proxy-groups:
  - { name: PROXY, type: fallback, proxies: [First, Twin, DIRECT] }
rules: ['MATCH,PROXY']
`;

  it('names the exit that the browser used if it differs from the route', async () => {
    const { handlers, report } = setup();
    await handlers.addLocalProfile({ name: 'Failover', text: FAILOVER });
    const page = async (event: Partial<RequestEvent>) => {
      report({ type: 'main_frame', ...event });
      const [entry] = await handlers.getLog({});
      expect((await handlers.getSite()).otherExit).toBe(entry!.otherExit);
      return entry!.otherExit;
    };
    expect(await page({ proxy: { host: 'first.example', port: 8080 } })).toBeUndefined();
    // The member of the group comes before another proxy with the same address.
    expect(await page({ proxy: { host: '2001:db8::1', port: 8080 } })).toBe('Twin');
    expect(await page({ proxy: null })).toBe('DIRECT');
    expect(await page({ proxy: { host: 'other.example', port: 1 } })).toBe('other.example:1');
    // Chromium does not report the proxy, and a cached response used none.
    expect(await page({})).toBeUndefined();
    expect(await page({ proxy: null, fromCache: true })).toBeUndefined();
    expect(await page({ proxy: null, outcome: 'error', error: 'NS_ERROR_ABORT' })).toBeUndefined();

    // The popup describes the current route, which the loaded page did not take.
    await page({ proxy: null });
    await handlers.setSiteRule({ domain: 'site.example', action: 'direct' });
    expect((await handlers.getSite()).otherExit).toBeUndefined();
  });

  it('claims no route while ProxyHelper does not control the proxy', async () => {
    let control = 'controlled_by_this_extension';
    const { handlers, request, engine } = setup({
      getControl: () => Promise.resolve(control as 'controlled_by_this_extension'),
    });
    await handlers.addLocalProfile({ name: 'Failover', text: FAILOVER });
    const latest = async () => {
      request('https://www.site.example/', 'net::ERR_PROXY_CONNECTION_FAILED');
      return (await handlers.getLog({}))[0]!;
    };
    expect(await latest()).toMatchObject({ route: { via: ['PROXY', 'First'] }, hint: {} });
    await handlers.setEnabled({ enabled: false });
    const off = await latest();
    expect(off.route).toMatchObject({ kind: 'unrouted', via: [], pac: '' });
    expect(off.hint).toBeUndefined();
    await handlers.setEnabled({ enabled: true });
    expect((await latest()).route.kind).toBe('rule');
    control = 'controlled_by_other_extensions';
    await engine.request('test');
    expect((await latest()).route.kind).toBe('unrouted');
  });
});

let rpc: RpcHandlers;
let store: Store;
let responses: Map<string, { status: number; text: string }>;
beforeEach(() => ({ handlers: rpc, store, responses } = setup()));

const desk: ProxyBase = { name: 'Desk', type: 'http', server: 'desk.example', port: 8080 };
const names = async () => ((await rpc.getOverlay()).proxies ?? []).map((p) => p.name);
const primary = async () => (await rpc.getStatus()).groups.find((g) => g.name === 'PROXY')!;

describe('Overlay changes', () => {
  it('preserves a manual route referenced through a secondary profile group', async () => {
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.addLocalProfile({
      name: 'Groups',
      text: `
proxy-groups:
  - { name: Other, type: select, proxies: [Desk, DIRECT] }
  - { name: Main, type: select, proxies: [DIRECT] }
rules: ['DOMAIN,protected.test,Other', 'MATCH,Main']
`,
    });
    await rpc.selectProxy({ group: 'Other', proxy: 'Desk' });
    await expect(
      rpc.saveManualProxy({ proxy: { ...desk, name: 'Home' }, replaces: 'Desk' }),
    ).rejects.toThrow(/Other/);
    expect(await names()).toEqual(['Desk']);
    expect((await rpc.getStatus()).groups.find((group) => group.name === 'Other')?.now).toBe(
      'Desk',
    );
  });

  it('rejects a stale rule draft after a proxy rename without undoing the rename', async () => {
    await rpc.saveManualProxy({ proxy: desk });
    const base = ['DOMAIN,protected.test,Desk', 'MATCH,DIRECT'];
    await rpc.saveCustomRules({ rules: base });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'Home' }, replaces: 'Desk' });
    await expect(
      rpc.saveCustomRules({ rules: [...base, '# draft'], base: base.join('\n') }),
    ).rejects.toThrow(/changed/i);
    expect((await rpc.getOverlay()).rules).toEqual(['DOMAIN,protected.test,Home', 'MATCH,DIRECT']);
  });

  it('keeps a subscription exit when its manual namesake is renamed', async () => {
    const { id } = await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'Work' });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'Work' } });
    const manual = (await primary()).members.find((m) => m.origin === 'manual')!;
    expect(manual.name).not.toBe('Work');
    const measurement = { delay: 9, alive: true, testedAt: 1 };
    await store.mergeHealth(id, { Work: measurement, [manual.name]: measurement });
    await rpc.saveManualProxy({ proxy: desk, replaces: 'Work' });
    expect((await rpc.getStatus()).exit).toBe('Work');
    expect(await store.getHealth(id)).toEqual({ Work: measurement });
  });

  it('tracks the new resolved name in active and inactive profiles', async () => {
    const { id } = await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'Desk' });
    await rpc.setActiveProfile({ id: null });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'Desk' });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'Work' }, replaces: 'Desk' });
    expect((await rpc.getStatus()).exit).toBe('Work');
    await rpc.setActiveProfile({ id });
    const manual = (await primary()).members.find((m) => m.origin === 'manual')!;
    expect(manual.name).not.toBe('Work');
    expect((await store.getSelections(id)).PROXY).toBe(manual.name);
    expect((await rpc.getStatus()).exit).toBe(manual.name);
  });

  it('renames only custom rule targets including nested conditions and parameters', async () => {
    await rpc.saveManualProxy({ proxy: desk });
    const rules = [
      '# Desk',
      'DOMAIN-SUFFIX,protected.test,Desk',
      'AND,((DOMAIN,Desk),(DST-PORT,443)), Desk ,no-resolve',
      'DOMAIN,Desk,DIRECT',
      'MATCH,DIRECT',
    ];
    await rpc.saveCustomRules({ rules });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'Home' }, replaces: 'Desk' });
    expect((await rpc.getOverlay()).rules).toEqual([
      '# Desk',
      'DOMAIN-SUFFIX,protected.test,Home',
      'AND,((DOMAIN,Desk),(DST-PORT,443)), Home ,no-resolve',
      'DOMAIN,Desk,DIRECT',
      'MATCH,DIRECT',
    ]);
  });

  it('leaves a shared rule and node untouched if a rename is ambiguous', async () => {
    await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.saveCustomRules({ rules: ['MATCH,Desk'] });
    const before = await rpc.getOverlay();
    await expect(
      rpc.saveManualProxy({ proxy: { ...desk, name: 'Work' }, replaces: 'Desk' }),
    ).rejects.toThrow(/rule/i);
    expect(await rpc.getOverlay()).toEqual(before);
  });

  it('keeps the unmeasured auto exit after adding a manual proxy', async () => {
    await rpc.addLocalProfile({ name: 'Auto', text: 'http://one.example:1#One' });
    expect((await rpc.getStatus()).exit).toBe('One');
    await rpc.saveManualProxy({ proxy: desk });
    expect((await rpc.getStatus()).exit).toBe('One');
  });

  it('keeps the other parts of the overlay on each write', async () => {
    await store.updateOverlay(() => ({ siteRules: [{ domain: 'a.example', action: 'direct' }] }));
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.saveCustomRules({ rules: ['DOMAIN,b.example,DIRECT'] });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'Second' } });
    await rpc.removeManualProxy({ name: 'Desk' });
    expect(await rpc.getOverlay()).toEqual({
      siteRules: [{ domain: 'a.example', action: 'direct' }],
      rules: ['DOMAIN,b.example,DIRECT'],
      proxies: [{ ...desk, name: 'Second' }],
    });
  });

  it('rejects invalid manual proxies without storing them', async () => {
    await rpc.saveManualProxy({ proxy: desk });
    await expect(rpc.saveManualProxy({ proxy: desk })).rejects.toThrow('already named Desk');
    await expect(
      rpc.saveManualProxy({ proxy: { ...desk, name: 'Bad', port: 70000 } }),
    ).rejects.toThrow('65535');
    expect(await names()).toEqual(['Desk']);
  });

  it('edits a proxy in place, keeps it selected and forgets its old latency', async () => {
    for (const name of ['A', 'B', 'C']) await rpc.saveManualProxy({ proxy: { ...desk, name } });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'B' });
    await store.mergeHealth('default', { B: { delay: 9, alive: true, testedAt: 1 } });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'B2', port: 81 }, replaces: 'B' });
    expect(await names()).toEqual(['A', 'B2', 'C']);
    expect((await primary()).now).toBe('B2');
    expect(await store.getHealth('default')).toEqual({});
  });

  it('tests one proxy without measuring the rest of the group', async () => {
    for (const name of ['A', 'B']) await rpc.saveManualProxy({ proxy: { ...desk, name } });
    const status = await rpc.testGroup({ group: 'GLOBAL', proxy: 'B' });
    const members = status.groups.find((g) => g.name === 'PROXY')!.members;
    expect(members.find((m) => m.name === 'B')).toMatchObject({ delay: 12, alive: true });
    expect(members.find((m) => m.name === 'A')?.delay).toBeUndefined();
  });

  it('keeps the current exit when proxies are added to a working profile', async () => {
    await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await rpc.saveManualProxy({ proxy: desk });
    expect((await primary()).members[0]?.name).toBe('Desk');
    expect((await rpc.getStatus()).exit).toBe('Work');
    await rpc.importLinks({ text: 'http://one.example:1#One' });
    expect((await rpc.getStatus()).exit).toBe('Work');
  });

  it('connects the first proxy added to an empty profile', async () => {
    await rpc.saveManualProxy({ proxy: desk });
    expect((await rpc.getStatus()).exit).toBe('Desk');
  });

  it('keeps the fallback after deleting a selected node unless the user explicitly undoes', async () => {
    await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'Desk' });
    await rpc.removeManualProxy({ name: 'Desk' });
    expect((await rpc.getStatus()).exit).toBe('Work');
    await rpc.saveManualProxy({ proxy: desk, index: 0 });
    expect((await rpc.getStatus()).exit).toBe('Desk');
    await rpc.removeManualProxy({ name: 'Desk' });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'Lab' } });
    expect((await rpc.getStatus()).exit).toBe('Work');
  });

  it('normalizes a cleared geodata URL to the default before saving', async () => {
    const initial = await rpc.getSettings();
    await rpc.updateSettings({ patch: { geodataBase: 'https://example.test/geo' } });
    await rpc.updateSettings({ patch: { geodataBase: '  ' } });
    expect((await rpc.getSettings()).geodataBase).toBe(initial.geodataBase);
  });

  it('restores a deleted proxy at its previous position', async () => {
    for (const name of ['A', 'B', 'C']) await rpc.saveManualProxy({ proxy: { ...desk, name } });
    await rpc.removeManualProxy({ name: 'B' });
    await rpc.saveManualProxy({ proxy: { ...desk, name: 'B' }, index: 1 });
    expect(await names()).toEqual(['A', 'B', 'C']);
  });

  it('returns unreadable share links and counts proxies the browser cannot use', async () => {
    const result = await rpc.importLinks({ text: `${LINKS}\n# note\n\nnot a link\nsocks5://x` });
    expect(result).toMatchObject({
      added: ['One', 'Two'],
      unusable: 1,
      rejected: ['not a link', 'socks5://x'],
    });
  });

  it('imports plain addresses with the chosen protocol', async () => {
    const text = 'gate.example:7000:demo:secret\ngate.example:x\nhttp://one.example:1#One';
    const result = await rpc.importLinks({ text, plainType: 'https' });
    expect(result).toMatchObject({
      added: ['gate.example:7000', 'One'],
      unusable: 0,
      rejected: ['gate.example:x'],
    });
    expect((await rpc.getOverlay()).proxies?.[0]).toEqual({
      name: 'gate.example:7000',
      type: 'http',
      tls: true,
      server: 'gate.example',
      port: 7000,
      username: 'demo',
      password: 'secret',
    });
  });
});

describe('Name collisions after an update', () => {
  const remote = (proxies: string) => `
proxies:
  - { name: Office, type: http, server: office.example, port: 80 }
${proxies}
proxy-groups:
  - { name: PROXY, type: select, include-all-proxies: true }
rules: ['MATCH,PROXY']
`;
  const twin = '  - { name: Desk, type: http, server: other.example, port: 80 }';

  it('keeps custom rules attached to the same manual node per profile through alias changes', async () => {
    const { handlers: rpc, responses } = setup();
    responses.set(SUBSCRIPTION, { status: 200, text: remote('') });
    const { id } = await rpc.addRemoteProfile({ url: SUBSCRIPTION });
    const other = await rpc.addLocalProfile({ name: 'Other', text: remote(twin) });
    await rpc.saveManualProxy({ proxy: desk });
    const rules = [
      'DOMAIN,work.example,Desk',
      'AND,((DOMAIN,mail.example),(DST-PORT,443)),Desk,no-resolve',
    ];
    await rpc.saveCustomRules({ rules });
    const route = async (host = 'work') =>
      (await rpc.explain({ url: 'https://' + host + '.example/' })).pac;
    expect(await route()).toContain('desk.example');
    responses.set(SUBSCRIPTION, { status: 200, text: remote(twin) });
    await rpc.refreshProfile({ id });
    expect(await route()).toContain('desk.example');
    expect(await route('mail')).toContain('desk.example');
    expect((await rpc.getOverlay()).rules).toEqual(rules);
    const exported = await rpc.exportConfig({ id, includeOverlay: true, redact: false });
    const alias = (await rpc.explain({ url: 'https://work.example/' })).target;
    expect(alias).not.toBe('Desk');
    expect(exported.text).toContain(`DOMAIN,work.example,${alias}`);
    await rpc.setActiveProfile({ id: other.id });
    expect(await route()).toContain('other.example');
    await rpc.setActiveProfile({ id });
    expect(await route()).toContain('desk.example');
    await rpc.saveCustomRules({
      rules: ['DOMAIN, work.example, Desk', rules[1]!, 'DOMAIN,new.example,Desk'],
    });
    expect(await route('new')).toContain('other.example');
    expect(await route()).toContain('desk.example');
    responses.set(SUBSCRIPTION, { status: 200, text: remote('') });
    await rpc.refreshProfile({ id });
    expect(await route()).toContain('desk.example');
  });

  it('keeps pending alias changes when a manual node is edited from a different profile', async () => {
    const { handlers: rpc, responses } = setup();
    responses.set(SUBSCRIPTION, { status: 200, text: remote('') });
    const { id } = await rpc.addRemoteProfile({ url: SUBSCRIPTION });
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'Desk' });
    await rpc.saveCustomRules({ rules: ['DOMAIN,work.example,Desk'] });
    await rpc.setActiveProfile({ id: null });
    responses.set(SUBSCRIPTION, { status: 200, text: remote(twin) });
    await rpc.refreshProfile({ id });
    await rpc.saveManualProxy({ replaces: 'Desk', proxy: { ...desk, port: 8081 } });
    await rpc.setActiveProfile({ id });
    for (const host of ['work.example', 'default.example']) {
      expect((await rpc.explain({ url: 'https://' + host + '/' })).pac).toBe(
        'PROXY desk.example:8081',
      );
    }
  });

  it('keeps the selected manual proxy when a subscription brings in the same name', async () => {
    const { handlers: rpc, engine, responses } = setup();
    const exitServer = async () => {
      const { effective, compiled } = await engine.state();
      return effective.proxies.get(compiled.meta.groups.PROXY!.now!)?.proxy.server;
    };
    responses.set(SUBSCRIPTION, { status: 200, text: remote('') });
    const { id } = await rpc.addRemoteProfile({ url: SUBSCRIPTION });
    await rpc.saveManualProxy({ proxy: desk });
    await rpc.selectProxy({ group: 'PROXY', proxy: 'Desk' });
    expect(await exitServer()).toBe('desk.example');

    responses.set(SUBSCRIPTION, { status: 200, text: remote(twin) });
    await rpc.refreshProfile({ id });
    expect(await exitServer()).toBe('desk.example');

    // The alias goes away together with the other proxy.
    responses.set(SUBSCRIPTION, { status: 200, text: remote('') });
    await rpc.refreshProfile({ id });
    expect(await exitServer()).toBe('desk.example');
  });
});

describe('Profiles', () => {
  it('refuses an empty normalized edit and keeps usable entries in a partial profile', async () => {
    const { id } = await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await expect(rpc.saveProfileText({ id, text: 'proxies: expired' })).rejects.toThrow();
    expect((await rpc.getProfile({ id })).text).toBe(PROFILE);
    const text = 'proxies: [broken, { name: A, type: http, server: a.example, port: 80 }]';
    const saved = await rpc.saveProfileText({ id, text });
    expect(saved.text).toBe(text);
    expect(saved.diagnostics.some((d) => d.code === 'proxy.invalid')).toBe(true);
  });

  it('stores a subscription only after a successful download', async () => {
    await expect(rpc.addRemoteProfile({ url: 'https://' })).rejects.toThrow('must start with');
    await expect(rpc.addRemoteProfile({ url: SUBSCRIPTION })).rejects.toThrow('404');
    expect(await rpc.listProfiles()).toEqual([]);

    responses.set(SUBSCRIPTION, { status: 200, text: PROFILE });
    const added = await rpc.addRemoteProfile({ url: SUBSCRIPTION });
    expect(added).toMatchObject({ name: 'sub.example', active: true, format: 'clash' });
    expect((await primary()).now).toBe('Work');
  });

  it('keeps the working profile when a refresh returns nothing usable', async () => {
    responses.set(SUBSCRIPTION, { status: 200, text: PROFILE });
    const { id } = await rpc.addRemoteProfile({ url: SUBSCRIPTION });
    for (const response of [
      { status: 500, text: '' },
      { status: 200, text: '<html>Sign in</html>' },
      { status: 200, text: 'socks5://missing-port' },
      { status: 200, text: 'proxies: expired' },
      { status: 200, text: 'proxies: [broken]' },
      { status: 200, text: 'proxies: [{name: A, type: http}]' },
      { status: 200, text: 'proxies: [{name: A, type: socks5, server: a.example, port: 65536}]' },
      {
        status: 200,
        text: 'proxy-providers: {x: {type: inline, payload: [{name: A, type: http}]}}',
      },
      { status: 200, text: 'rules: [expired]' },
      { status: 200, text: 'proxy-providers: {x: expired}' },
    ]) {
      responses.set(SUBSCRIPTION, response);
      await expect(rpc.refreshProfile({ id })).rejects.toThrow();
      expect((await rpc.getProfile({ id })).text).toBe(PROFILE);
      expect((await rpc.listProfiles())[0]?.lastError).toBeTruthy();
    }
    responses.set(SUBSCRIPTION, { status: 200, text: PROFILE });
    expect((await rpc.refreshProfile({ id })).lastError).toBeUndefined();
  });

  it('shows and exports the requested profile rather than the active one', async () => {
    await rpc.addLocalProfile({ name: 'Active', text: PROFILE });
    const spare = await rpc.addLocalProfile({ name: 'Spare', text: LINKS });
    const viewed = await rpc.getProfile({ id: spare.id });
    expect(viewed.stats).toMatchObject({ proxies: 2, usable: 1, byType: { http: 1, vless: 1 } });
    const fallback = await rpc.getProfile({ id: null });
    expect(fallback).toMatchObject({ kind: 'default', text: '', stats: { proxies: 0 } });

    const options = { includeOverlay: true, redact: false };
    expect((await rpc.exportConfig({ id: spare.id, ...options })).text).toContain('one.example');
    expect((await rpc.exportConfig({ id: null, ...options })).text).not.toContain('work.example');
  });

  it('rejects broken edits and reports the line', async () => {
    const { id } = await rpc.addLocalProfile({ name: 'Local', text: PROFILE });
    await expect(rpc.saveProfileText({ id, text: 'proxies:\n  - {' })).rejects.toThrow(/Line \d/);
    expect((await rpc.getProfile({ id })).text).toBe(PROFILE);
  });
});

describe('Routing updates', () => {
  const secured = { ...desk, username: 'demo', password: 'one' };

  it('hands over credentials before applying routes and again when only the password changes', async () => {
    let atApply: Credential | undefined;
    let applied = 0;
    const { handlers, credentials } = setup({
      apply: () => {
        applied++;
        atApply = credentials().get('desk.example:8080');
        return Promise.resolve();
      },
    });
    await handlers.saveManualProxy({ proxy: secured });
    expect(atApply).toEqual({ username: 'demo', password: 'one' });
    const before = applied;
    await handlers.saveManualProxy({ proxy: { ...secured, password: 'two' }, replaces: 'Desk' });
    expect(applied).toBe(before);
    expect(credentials().get('desk.example:8080')?.password).toBe('two');
  });

  it('releases the browser at startup while turned off', async () => {
    let released = 0;
    const { handlers, store } = setup({
      release: () => Promise.resolve(void released++),
      // Firefox reports this until it receives its first decision and holds requests meanwhile.
      getControl: () => Promise.resolve('controllable_by_this_extension'),
    });
    await store.updateSettings({ enabled: false });
    await handlers.getStatus();
    expect(released).toBe(1);
  });

  it('blocks all sites if the profile cannot be processed, and can still be turned off', async () => {
    let route = '';
    let released = 0;
    const { handlers, ports, engine } = setup({
      apply: (table) => {
        route = createRuntime().route(table, 'https://www.site.example/', 'www.site.example');
        return Promise.resolve();
      },
      release: () => Promise.resolve(void released++),
    });
    const { id } = await handlers.addLocalProfile({ name: 'work', text: PROFILE });
    await handlers.setMode({ mode: 'global' });
    expect(route).toContain('work.example');

    // Damaged storage, like any other error while reading the profile.
    await ports.blobs.set(`source:${id}`, 5);
    await engine.request('test');
    expect(route).toBe(DEFAULT_BLACKHOLE);
    expect((await handlers.getStatus()).lastApply.error).toMatch(/^This profile cannot be used/);

    await handlers.setMode({ mode: 'direct' });
    expect(route).toBe('DIRECT');
    expect((await handlers.setEnabled({ enabled: false })).enabled).toBe(false);
    expect(released).toBe(1);
    await handlers.setEnabled({ enabled: true });
    await handlers.setActiveProfile({ id: null });
    expect((await handlers.getStatus()).lastApply.error).toBeUndefined();
  });

  it('reports a routing table the browser cannot run once, until the next update', async () => {
    const { handlers, engine } = setup();
    let events = 0;
    engine.onChange(() => events++);
    await handlers.saveManualProxy({ proxy: desk });
    events = 0;
    engine.routingFailed('ERR_PAC_SCRIPT_FAILED: line 3');
    engine.routingFailed('ERR_PAC_SCRIPT_FAILED: line 3');
    expect(events).toBe(1);
    expect((await handlers.getStatus()).lastApply.error).toBe('ERR_PAC_SCRIPT_FAILED: line 3');
    await handlers.setMode({ mode: 'global' });
    expect((await handlers.getStatus()).lastApply.error).toBeUndefined();
  });

  it('keeps a routing failure that arrives during an update of the same routes', async () => {
    const { handlers, engine } = setup();
    await handlers.saveManualProxy({ proxy: desk });
    const update = engine.request('control-changed');
    engine.routingFailed('ERR_PAC_SCRIPT_FAILED');
    expect((await update).applyError).toBe('ERR_PAC_SCRIPT_FAILED');
    // The browser reports nothing until the next request, so later updates must not clear it either.
    expect((await engine.request('health')).applyError).toBe('ERR_PAC_SCRIPT_FAILED');
    await handlers.setEnabled({ enabled: false });
    expect((await handlers.setEnabled({ enabled: true })).lastApply.error).toBeUndefined();
  });

  it('reports missing website access where routing depends on it and refuses to measure latency', async () => {
    const firefox = setup({ needsSiteAccess: true });
    firefox.access.granted = false;
    await firefox.handlers.saveManualProxy({ proxy: desk });
    const status = await firefox.handlers.getStatus();
    expect(status.siteAccess).toBe('unrouted');
    expect(status.lastApply.error).toContain('access all websites');
    await expect(firefox.handlers.testGroup({})).rejects.toThrow('need an active proxy');
    await firefox.store.updateSettings({ enabled: false });
    expect((await firefox.handlers.setEnabled({ enabled: false })).lastApply.error).toBeUndefined();

    const chromium = setup({ needsSiteAccess: false });
    chromium.access.granted = false;
    await chromium.handlers.saveManualProxy({ proxy: desk });
    expect(await chromium.handlers.getStatus()).toMatchObject({ siteAccess: 'limited' });
    await chromium.handlers.testGroup({});
  });
});
