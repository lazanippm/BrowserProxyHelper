/**
 * @proxyhelper/inject patches time zones, languages and WebRTC in the page MAIN world.
 *
 * Requirements from docs/ARCHITECTURE.md §3 and §10
 * - Bundle as a standalone IIFE with no dependencies (build.ts emits inject/apply.js in the extension).
 * - Run in the page without extension APIs.
 * - Install patches before any page script runs and preserve the appearance of native functions.
 *
 * The extension background only needs the config types and file layout exported here. The patches run only in the page.
 */

export type { IdentityConfig } from './config.ts';
export {
  APPLY_FILE,
  BOOT_FILE,
  CONFIG_GLOBAL,
  INJECT_DIR,
  WEBRTC_HIDE_FILE,
  bootSource,
  languageFile,
  languageSource,
  scriptFiles,
  timeZoneFile,
  timeZoneSource,
  webRtcHideSource,
} from './files.ts';
