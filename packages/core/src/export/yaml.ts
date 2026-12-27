/**
 * Export YAML that mihomo can load, optionally merging the overlay and masking credentials (COMPAT §2).
 */
import { stringify } from 'yaml';
import type { MihomoConfig } from '../model/types.ts';
import { isRuleComment } from '../parse/rule.ts';
import { resolveConfig, siteRuleLine, type Overlay } from '../resolve/index.ts';
import { PRESET_AUTO_NAME } from '../resolve/names.ts';
import { autoGroupMembers } from '../resolve/presets.ts';
import { redactConfig } from './redact.ts';

export interface ExportOptions {
  /** Merge manual proxies, custom rules and site rules before exporting. */
  overlay?: Overlay;
  /** Primary group for site rules and manual proxies. */
  primaryGroup?: string | null;
  /** Resolved names in overlay order, including collisions with downloaded provider entries. */
  manualNames?: readonly string[];
  /** The config comes from buildPresetConfig, so its automatic group also tests manual proxies. */
  generated?: boolean;
  /** Mask credentials, tokens and private links throughout the file. See redact.ts. */
  redact?: boolean;
}

/** Merge the overlay without modifying the original config. */
export function mergeOverlay(
  config: MihomoConfig,
  overlay: Overlay,
  primaryGroup: string | null,
  generated = false,
  manualNames?: readonly string[],
): MihomoConfig {
  const out: MihomoConfig = structuredCloneConfig(config);
  const manual = overlay.proxies ?? [];
  if (manual.length) {
    // Keep provider names reserved when promoting manual entries to top-level proxies.
    // Standalone exports can resolve inline providers. Name assignment is platform-independent.
    const addedNames =
      manualNames?.length === manual.length
        ? [...manualNames]
        : resolveConfig({ config, overlay, platform: 'chromium' }).value.manualNames;
    const added = manual.map((proxy, index) => ({ ...proxy, name: addedNames[index]! }));
    out.proxies = [...(out.proxies ?? []), ...added];
    out['proxy-groups'] = (out['proxy-groups'] ?? []).map((group) => {
      if (group.name === primaryGroup) {
        const others = (group.proxies ?? []).filter((name) => !addedNames.includes(name));
        return { ...group, proxies: [...addedNames, ...others] };
      }
      if (generated && group.name === PRESET_AUTO_NAME) {
        return { ...group, proxies: autoGroupMembers(group.proxies ?? [], addedNames) };
      }
      return group;
    });
  }
  const extraRules = [
    ...(overlay.siteRules ?? []).map((site) => siteRuleLine(site, primaryGroup)),
    ...(overlay.rules ?? []).filter((line) => !isRuleComment(line)),
  ];
  if (extraRules.length) out.rules = [...extraRules, ...(out.rules ?? [])];
  return out;
}

function structuredCloneConfig(config: MihomoConfig): MihomoConfig {
  return JSON.parse(JSON.stringify(config)) as MihomoConfig;
}

export function exportConfigYaml(config: MihomoConfig, options: ExportOptions = {}): string {
  const merged = options.overlay
    ? mergeOverlay(
        config,
        options.overlay,
        options.primaryGroup ?? null,
        options.generated,
        options.manualNames,
      )
    : structuredCloneConfig(config);
  return stringify(options.redact ? redactConfig(merged) : merged, {
    lineWidth: 0,
    aliasDuplicateObjects: false,
  });
}
