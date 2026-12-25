import type { Browser } from 'wxt/browser';
import type { PlatformPorts } from '../ports.ts';
import { createAction, createScheduler, createTabs } from '../shared/browser-ui.ts';
import { createCommands, createMenus, createRequestObserver } from '../shared/events.ts';
import { createHttp, headerUserAgent } from '../shared/http.ts';
import { createHeaderPort, createPrivacyPort, createScriptPort } from '../shared/identity.ts';
import { getExtensionVersion } from '../shared/manifest.ts';
import { broadcast, runtimeTransport } from '../shared/runtime-transport.ts';
import { createLocks, indexedDbBlobs, storageArea } from '../shared/storage.ts';
import { createFirefoxAuth, createFirefoxProxyDriver } from './proxy.ts';

/** Firefox DNR resource types exclude Chromium's webbundle and webtransport. */
const RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'other',
] as const;

/**
 * Build Firefox ports (MV3, Firefox 128+) synchronously at background startup so that
 * proxy.onRequest, onAuthRequired and other listeners register at the top level.
 */
export function createFirefoxPlatform(): PlatformPorts {
  const auth = createFirefoxAuth();
  return {
    platform: 'firefox',
    transport: runtimeTransport,
    local: storageArea('local'),
    session: storageArea('session'),
    blobs: indexedDbBlobs,
    locks: createLocks(),
    proxy: createFirefoxProxyDriver(auth),
    auth,
    scheduler: createScheduler(),
    action: createAction(),
    tabs: createTabs(),
    http: createHttp(headerUserAgent),
    requests: createRequestObserver(),
    commands: createCommands(),
    menus: createMenus(),
    // Firefox lacks matchOriginAsFallback, so frames inheriting an origin (e.g. about:blank) are excluded (COMPAT §6).
    scripts: createScriptPort({ matchOriginAsFallback: false }),
    headers: createHeaderPort([
      ...RESOURCE_TYPES,
    ] as unknown as Browser.declarativeNetRequest.ResourceType[]),
    privacy: createPrivacyPort(),
    broadcast,
    version: getExtensionVersion(),
    now: () => Date.now(),
  };
}
