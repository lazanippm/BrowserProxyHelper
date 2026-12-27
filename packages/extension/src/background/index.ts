/**
 * This entry point runs each time the MV3 service worker wakes up.
 * Register all event listeners synchronously here (docs/ARCHITECTURE.md §7).
 */
import { fnv1a, probeUrl, testUrlFor } from '@proxyhelper/core';
import type { BackgroundEvent } from '../messaging/contract.ts';
import { serveRpc } from '../messaging/server.ts';
import type { PlatformPorts } from '../platform/ports.ts';
import { Store } from '../storage/store.ts';
import { BackupService } from './backup.ts';
import { updateBadge } from './badge.ts';
import { proxyKey } from './diagnose.ts';
import { Engine, type EngineState } from './engine.ts';
import { HealthService } from './health.ts';
import { IdentityService, WebRtcGuard } from './identity.ts';
import { loginOf, sameLogin } from './logins.ts';
import { ProfileService } from './profiles.ts';
import { ProviderService } from './providers.ts';
import { ProxyAuthTracker } from './proxy-auth.ts';
import { RequestLog } from './request-log.ts';
import { createHandlers } from './rpc.ts';
import { setupShortcuts } from './shortcuts.ts';
import { statusView } from './views.ts';

const ALARMS = { profiles: 'ph-profiles', health: 'ph-health', providers: 'ph-providers' } as const;

export interface Background {
  engine: Engine;
  store: Store;
}

export function startBackground(ports: PlatformPorts): Background {
  const startedAt = ports.now();
  const store = new Store(ports);
  const emit = (type: BackgroundEvent['type']) => ports.broadcast({ kind: 'ph-event', type });

  // eslint-disable-next-line prefer-const -- Engine and ProviderService reference each other
  let engine: Engine;
  const providers = new ProviderService(
    ports,
    store,
    () => void engine.request('providers'),
    () => emit('state-changed'),
  );
  engine = new Engine(ports, store, providers);
  const profilesChanged = async () => {
    try {
      await engine.request('profiles');
    } finally {
      emit('profiles-changed');
    }
  };
  const profiles = new ProfileService(ports, store, profilesChanged);
  const backup = new BackupService(ports, store, profilesChanged);
  const authTracker = new ProxyAuthTracker(ports.session, () => ports.now());
  const health = new HealthService(ports, store, engine, authTracker);
  const requestLog = new RequestLog(ports, engine, authTracker);
  const identity = new IdentityService(ports, store, engine, () => emit('identity-changed'));
  const webrtc = new WebRtcGuard(ports);

  // Register listeners synchronously
  serveRpc(
    ports.transport,
    createHandlers({
      ports,
      store,
      engine,
      profiles,
      providers,
      health,
      requestLog,
      identity,
      backup,
      authTracker,
      startedAt,
    }),
  );
  setupShortcuts(ports, store, engine);

  ports.auth.setResolver(async ({ host, port }) => {
    const state = await engine.state();
    if (!state.settings.enabled || state.control !== 'controlled_by_this_extension') return 'pass';
    const credential = state.credentials.get(`${host.toLowerCase()}:${port}`);
    const key = proxyKey(host, port);
    const stale = authTracker.keepsOtherLogin(key, credential);
    authTracker.challenged(host, port, credential);
    // The browser gave up its old login, so the warning about it can go.
    if (stale) emit('state-changed');
    return credential ?? 'cancel';
  });
  ports.auth.onRejected(({ host, port }) => authTracker.rejected(host, port));

  ports.proxy.onControlChanged(() => void engine.request('control-changed'));
  ports.proxy.onError((message) => engine.routingFailed(message));
  ports.siteAccess.onChanged(() => void engine.request('site-access'));
  ports.privacy.onWebRtcChanged(() => void engine.state().then((state) => webrtc.sync(state)));

  ports.scheduler.onAlarm((name) => {
    if (name === ALARMS.profiles) {
      void profiles.refreshDue();
      void backup.expire();
    } else if (name === ALARMS.health) void health.autoTest();
    else if (name === ALARMS.providers) {
      void engine
        .state()
        .then((s) =>
          providers.refresh(
            s.profileKey,
            s.config,
            s.effective,
            false,
            s.settings.enabled && !s.applyError ? s.compiled : undefined,
          ),
        );
    }
  });

  let lastWarmUp = '';
  engine.onChange((state) => {
    emit('state-changed');
    void identity.sync(state);
    void webrtc.sync(state);
    void store.getHealth(state.profileKey).then((h) => {
      const view = statusView(state, h, providers, ports.platform);
      return updateBadge(ports.action, state, view.exit);
    });
    // A new login leaves the PAC unchanged.
    const warmUp = `${state.hash}:${fnv1a(JSON.stringify([...state.credentials]))}`;
    if (warmUp !== lastWarmUp) {
      lastWarmUp = warmUp;
      warmUpAuth(ports, state, authTracker);
    }
  });

  // Startup. Chromium keeps the PAC of the last session, including temporary site rules, until this code runs.
  // Listening for the browser start makes it run then instead of at the first event.
  ports.scheduler.onBrowserStart(() => undefined);
  void ports.scheduler.schedule(ALARMS.profiles, 30);
  void ports.scheduler.schedule(ALARMS.health, 5);
  void ports.scheduler.schedule(ALARMS.providers, 30);
  void engine
    .request('startup')
    .catch((error: unknown) => console.error('[ProxyHelper] Startup failed', error));

  return { engine, store };
}

/**
 * Chromium can prompt for credentials on requests hidden from extensions, such as the new tab page.
 * After each update, prime its cache with a request through each authenticated proxy (as in Proxyverse).
 */
function warmUpAuth(ports: PlatformPorts, state: EngineState, tracker: ProxyAuthTracker): void {
  if (!state.settings.enabled || state.control !== 'controlled_by_this_extension') return;
  // Without site access, Firefox would send these requests directly.
  if (state.applyError) return;
  const testUrl = testUrlFor('http://www.gstatic.com/generate_204', ports.platform);
  for (const proxy of state.effective.proxies.values()) {
    const login = loginOf(proxy, ports.platform);
    const chosen = login && state.credentials.get(login.key);
    // Another proxy with the same address signs in instead.
    if (!login || !chosen || !sameLogin(login.credential, chosen)) continue;
    const token = state.compiled.meta.probeTokens[proxy.name];
    if (!token) continue;
    const { server, port } = proxy.proxy;
    // Record the warm-up status to catch proxies returning errors such as 403 without a 407 challenge.
    void ports.http
      .probe(probeUrl(testUrl, token, `warm${ports.now()}`), 8000)
      .then((result) => tracker.warmedUp(String(server), Number(port), result.status));
  }
}
