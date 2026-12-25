/**
 * Build the document-start scripts described in ADR-009 and ARCHITECTURE section 10.3.
 * Package the boot and apply scripts, a value file for each zone, language or flag,
 * and inject/zones.json so the background process can validate zones before registration.
 *
 * WXT calls this from build:publicAssets. Generated assets stay out of source control.
 */
import { INJECT_LANGUAGES, REGIONS, TIME_ZONE_ALIASES } from '../packages/core/src/index.ts';
import { bundleApplyScript } from '../packages/inject/build.ts';
import {
  APPLY_FILE,
  BOOT_FILE,
  INJECT_DIR,
  WEBRTC_HIDE_FILE,
  bootSource,
  languageFile,
  languageSource,
  timeZoneFile,
  timeZoneSource,
  webRtcHideSource,
} from '../packages/inject/src/files.ts';

export interface GeneratedAsset {
  relativeDest: string;
  contents: string;
}

export const ZONES_FILE = `${INJECT_DIR}/zones.json`;

/** Include zones supported by Node, their CLDR/IANA aliases and all zones in the region table. */
export function injectTimeZones(): string[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone'));
  zones.add('UTC');
  for (const [cldr, iana] of TIME_ZONE_ALIASES) {
    zones.add(cldr);
    zones.add(iana);
  }
  for (const region of REGIONS) {
    zones.add(region.timezone);
    for (const city of region.cities ?? []) zones.add(city.timezone);
  }
  return [...zones].sort();
}

export async function buildInjectAssets(
  options: { minify?: boolean } = {},
): Promise<GeneratedAsset[]> {
  const zones = injectTimeZones();
  const assets: GeneratedAsset[] = [
    { relativeDest: BOOT_FILE, contents: bootSource() },
    { relativeDest: APPLY_FILE, contents: await bundleApplyScript(options) },
    { relativeDest: WEBRTC_HIDE_FILE, contents: webRtcHideSource() },
    { relativeDest: ZONES_FILE, contents: JSON.stringify(zones) },
  ];
  for (const zone of zones) {
    assets.push({ relativeDest: timeZoneFile(zone), contents: timeZoneSource(zone) });
  }
  for (const tag of INJECT_LANGUAGES) {
    assets.push({ relativeDest: languageFile(tag), contents: languageSource(tag) });
  }
  return assets;
}
