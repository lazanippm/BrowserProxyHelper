import { getExtensionVersion } from '../shared/manifest.ts';
import { broadcast, runtimeTransport } from '../shared/runtime-transport.ts';
import { createAction, createScheduler, createTabs } from '../shared/browser-ui.ts';
import { createCommands, createMenus, createRequestObserver } from '../shared/events.ts';
import { createHeaderPort, createPrivacyPort, createScriptPort } from '../shared/identity.ts';
import { createSiteAccess } from '../shared/site-access.ts';
import { createLocks, indexedDbBlobs, storageArea } from '../shared/storage.ts';
import type { Browser } from 'wxt/browser';
import type { PlatformPorts } from '../ports.ts';
import { createChromiumHttp } from './http.ts';
import { createChromiumAuth, createChromiumProxyDriver } from './proxy.ts';

/** Include all Chromium DNR resource types. Omitting resourceTypes skips main documents. */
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
  'webtransport',
  'webbundle',
  'other',
] as const;

/** Build Chromium ports synchronously at service worker startup so listeners register at the top level. */
export function createChromiumPlatform(): PlatformPorts {
  return {
    platform: 'chromium',
    transport: runtimeTransport,
    local: storageArea('local'),
    session: storageArea('session'),
    blobs: indexedDbBlobs,
    locks: createLocks(),
    proxy: createChromiumProxyDriver(),
    siteAccess: createSiteAccess(),
    auth: createChromiumAuth(),
    scheduler: createScheduler(),
    action: createAction(),
    tabs: createTabs(),
    http: createChromiumHttp(),
    requests: createRequestObserver(),
    commands: createCommands(),
    menus: createMenus(),
    scripts: createScriptPort(),
    // @types/chrome declares an enum. The runtime uses these string values.
    headers: createHeaderPort([
      ...RESOURCE_TYPES,
    ] as unknown as Browser.declarativeNetRequest.ResourceType[]),
    privacy: createPrivacyPort(),
    broadcast,
    version: getExtensionVersion(),
    now: () => Date.now(),
  };
}
