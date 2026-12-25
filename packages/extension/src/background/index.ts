/**
 * This entry point runs each time the MV3 service worker wakes up.
 * Register all event listeners synchronously here (docs/ARCHITECTURE.md §7).
 */
import { probeUrl, testUrlFor } from '@proxyhelper/core';
import type { BackgroundEvent } from '../messaging/contract.ts';
import { serveRpc } from '../messaging/server.ts';
import type { PlatformPorts } from '../platform/ports.ts';
import { Store } from '../storage/store.ts';
import { updateBadge } from './badge.ts';
import { Engine, type EngineState } from './engine.ts';
import { HealthService } from './health.ts';
import { IdentityService, WebRtcGuard } from './identity.ts';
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
  const providers = new ProviderService(ports, store, () => void engine.request('providers'));
  engine = new Engine(ports, store, providers);
  const profiles = new ProfileService(ports, store, async () => {
    emit('profiles-changed');
    await engine.request('profiles');
  });
  const health = new HealthService(ports, store, engine);
  const authTracker = new ProxyAuthTracker(ports.session, () => ports.now());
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
      startedAt,
    }),
  );
  setupShortcuts(ports, store, engine);

  ports.auth.setResolver(async ({ host, port, prefetch }) => {
    const state = await engine.state();
    const credential = state.credentials.get(`${host.toLowerCase()}:${port}`);
    // Firefox prefetches credentials for connection setup. Only count actual proxy challenges.
    if (!prefetch) authTracker.challenged(host, port, credential !== undefined);
    return credential;
  });
  ports.auth.onRejected(({ host, port }) => authTracker.rejected(host, port));

  ports.proxy.onControlChanged(() => void engine.request('control-changed'));
  ports.privacy.onWebRtcChanged(() => void engine.state().then((state) => webrtc.sync(state)));

  ports.scheduler.onAlarm((name) => {
    if (name === ALARMS.profiles) void profiles.refreshDue();
    else if (name === ALARMS.health) void health.autoTest();
    else if (name === ALARMS.providers) {
      void engine.state().then((s) => providers.refresh(s.profileKey, s.config, s.effective));
    }
  });

  let lastWarmUpHash = '';
  engine.onChange((state) => {
    emit('state-changed');
    void identity.sync(state);
    void webrtc.sync(state);
    void store.getHealth(state.profileKey).then((h) => {
      const view = statusView(state, h, providers.downloading, ports.platform);
      return updateBadge(ports.action, state, view.exit);
    });
    if (state.hash !== lastWarmUpHash) {
      lastWarmUpHash = state.hash;
      warmUpAuth(ports, state, authTracker);
    }
  });

  // Startup
  void ports.scheduler.schedule(ALARMS.profiles, 30);
  void ports.scheduler.schedule(ALARMS.health, 5);
  void ports.scheduler.schedule(ALARMS.providers, 6 * 60);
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
  const testUrl = testUrlFor('http://www.gstatic.com/generate_204', ports.platform);
  for (const proxy of state.effective.proxies.values()) {
    if (!proxy.usable || (!proxy.proxy.username && !proxy.proxy.password)) continue;
    const token = state.compiled.meta.probeTokens[proxy.name];
    if (!token) continue;
    const { server, port } = proxy.proxy;
    // Record the warm-up status to catch proxies returning errors such as 403 without a 407 challenge.
    void ports.http
      .probe(probeUrl(testUrl, token, `warm${ports.now()}`), 8000)
      .then((result) => tracker.warmedUp(String(server), Number(port), result.status));
  }
}
