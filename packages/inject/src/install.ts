/**
 * Install identity patches in the current realm (the MAIN world of a page or frame) before any page script runs.
 * Read the config once and keep it stable for the lifetime of the page to prevent inconsistent results.
 */
import type { IdentityConfig } from './config.ts';
import { patchFrames } from './frames.ts';
import { patchIntl, patchLocaleMethods, patchTemporalNow } from './locale/intl-patch.ts';
import { patchNavigator } from './locale/navigator-patch.ts';
import { installToStringMask } from './mask.ts';
import { createDateTimeFormat, dateNow, getCanonicalLocales, resolvedOptions } from './natives.ts';
import type { Defaults } from './patch.ts';
import { patchDate } from './timezone/date-patch.ts';
import { hideWebRtc } from './webrtc.ts';

/** Return the browser’s canonical zone name, or undefined for an invalid zone. Chrome maps Asia/Kolkata to Asia/Calcutta. */
export function canonicalTimeZone(timeZone: string): string | undefined {
  try {
    return resolvedOptions(createDateTimeFormat('en-US', { timeZone })).timeZone;
  } catch {
    return undefined;
  }
}

/** Canonicalize language tags, discarding invalid entries and duplicates. Return undefined if none remain. */
export function canonicalLocales(locales: readonly string[] | undefined): string[] | undefined {
  if (!locales) return undefined;
  const out: string[] = [];
  for (const tag of locales) {
    try {
      const canonical = getCanonicalLocales(tag)[0];
      if (canonical && !out.includes(canonical)) out.push(canonical);
    } catch {
      // Skip invalid tags.
    }
  }
  return out.length ? out : undefined;
}

export interface InstallResult {
  timeZone?: string;
  locales?: string[];
  hideWebRtc: boolean;
}

/** Patch this realm. `installInto` does the same for the window of a frame or a popup. */
export function installIdentity(
  config: IdentityConfig,
  installInto?: (realm: typeof globalThis) => void,
): InstallResult {
  // Read the actual values before the Intl patches start returning the target values.
  const native = resolvedOptions(createDateTimeFormat(undefined, {}));
  const timeZone = config.timezone ? canonicalTimeZone(config.timezone) : undefined;
  const locales = canonicalLocales(config.locales);
  const hide = config.hideWebRtc === true;
  const result: InstallResult = { hideWebRtc: hide };
  if (timeZone) result.timeZone = timeZone;
  if (locales) result.locales = locales;
  if (!timeZone && !locales && !hide) return result;

  // A window that patchFrames prepared can stay when its page loads. Patching it again changes nothing for the page.
  installToStringMask();
  if (installInto) patchFrames(installInto);
  if (timeZone || locales) {
    const defaults: Defaults = { timeZone, locales };
    patchIntl(defaults);
    patchLocaleMethods(defaults);
    patchDate({
      timeZone: timeZone ?? native.timeZone,
      spoofZone: timeZone !== undefined,
      nameLocale: locales?.[0] ?? native.locale,
      now: dateNow(),
      defaults,
    });
  }
  if (timeZone) patchTemporalNow(timeZone);
  if (locales) patchNavigator(locales);
  if (hide) hideWebRtc();
  return result;
}
