/**
 * Injected script layout (ADR-009, ARCHITECTURE §10.3). The build generates files from these definitions,
 * and the background process uses the same names when registering them.
 *
 * Each registration runs boot.js to initialize the temporary config, then the time zone, language and flag files in order.
 * Each value file sets one value. Finally apply.js reads and deletes the temporary config and installs the patches.
 */
import type { IdentityConfig } from './config.ts';

/** Directory containing injected scripts in the extension package. */
export const INJECT_DIR = 'inject';
/** Temporary page global. The apply.js script deletes it immediately after reading it. */
export const CONFIG_GLOBAL = '__ph_cfg';

export const BOOT_FILE = `${INJECT_DIR}/boot.js`;
export const APPLY_FILE = `${INJECT_DIR}/apply.js`;
export const WEBRTC_HIDE_FILE = `${INJECT_DIR}/flag/webrtc-hide.js`;

/** Map `/` to `__` and `+` to `_plus_` in zone paths. Neither sequence occurs in zone names, so this mapping is unique. */
export function timeZoneFile(timeZone: string): string {
  return `${INJECT_DIR}/tz/${timeZone.split('/').join('__').split('+').join('_plus_')}.js`;
}

export function languageFile(tag: string): string {
  return `${INJECT_DIR}/lang/${tag}.js`;
}

/** Return scripts in registration order for the given config. Order matters. */
export function scriptFiles(config: IdentityConfig): string[] {
  const files = [BOOT_FILE];
  if (config.timezone) files.push(timeZoneFile(config.timezone));
  for (const tag of config.locales ?? []) files.push(languageFile(tag));
  if (config.hideWebRtc) files.push(WEBRTC_HIDE_FILE);
  files.push(APPLY_FILE);
  return files;
}

// Value file contents generated at build time

const target = `globalThis.${CONFIG_GLOBAL}`;

export function bootSource(): string {
  return `${target}={langs:[]};\n`;
}

export function timeZoneSource(timeZone: string): string {
  return `${target}.tz=${JSON.stringify(timeZone)};\n`;
}

export function languageSource(tag: string): string {
  return `${target}.langs.push(${JSON.stringify(tag)});\n`;
}

export function webRtcHideSource(): string {
  return `${target}.webrtc="hide";\n`;
}
