/**
 * Export YAML that mihomo can load, optionally merging the overlay and masking credentials (COMPAT §2).
 */
import { stringify } from 'yaml';
import type { MihomoConfig, ProxyBase } from '../model/types.ts';
import { isPlainObject } from '../parse/yaml.ts';
import { GLOBAL_GROUP, type Overlay } from '../resolve/index.ts';

const SECRET_FIELDS = new Set([
  'password',
  'username',
  'uuid',
  'auth',
  'auth-str',
  'auth_str',
  'private-key',
  'pre-shared-key',
  'psk',
  'token',
  'obfs-password',
]);

export const REDACTED = '******';

export interface ExportOptions {
  /** Merge manual proxies, custom rules and site rules before exporting. */
  overlay?: Overlay;
  /** Primary group for site rules and manual proxies. */
  primaryGroup?: string | null;
  /** Mask passwords, UUIDs and tokens in subscription paths. */
  redact?: boolean;
}

function redactUrl(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)/i.exec(url);
  return m ? `${m[1]}/${REDACTED}` : REDACTED;
}

function redactProxy(proxy: ProxyBase): ProxyBase {
  const out: ProxyBase = { ...proxy };
  for (const key of Object.keys(out)) {
    if (SECRET_FIELDS.has(key) && out[key] !== undefined && out[key] !== '') out[key] = REDACTED;
  }
  return out;
}

/** Merge the overlay without modifying the original config. */
export function mergeOverlay(
  config: MihomoConfig,
  overlay: Overlay,
  primaryGroup: string | null,
): MihomoConfig {
  const out: MihomoConfig = structuredCloneConfig(config);
  const manual = overlay.proxies ?? [];
  if (manual.length) {
    const existing = new Set((out.proxies ?? []).map((p) => p.name));
    const added = manual.filter((p) => !existing.has(p.name));
    out.proxies = [...(out.proxies ?? []), ...added];
    if (primaryGroup) {
      out['proxy-groups'] = (out['proxy-groups'] ?? []).map((group) =>
        group.name === primaryGroup
          ? { ...group, proxies: [...added.map((p) => p.name), ...(group.proxies ?? [])] }
          : group,
      );
    }
  }
  const target = primaryGroup ?? GLOBAL_GROUP;
  const siteRules = (overlay.siteRules ?? []).map(
    (site) =>
      `DOMAIN-SUFFIX,${site.domain},${site.action === 'proxy' ? target : site.action === 'direct' ? 'DIRECT' : 'REJECT'}`,
  );
  const extraRules = [...siteRules, ...(overlay.rules ?? [])];
  if (extraRules.length) out.rules = [...extraRules, ...(out.rules ?? [])];
  return out;
}

function structuredCloneConfig(config: MihomoConfig): MihomoConfig {
  return JSON.parse(JSON.stringify(config)) as MihomoConfig;
}

export function exportConfigYaml(config: MihomoConfig, options: ExportOptions = {}): string {
  let out = options.overlay
    ? mergeOverlay(config, options.overlay, options.primaryGroup ?? null)
    : structuredCloneConfig(config);
  if (options.redact) {
    out = {
      ...out,
      proxies: (out.proxies ?? []).map(redactProxy),
    };
    for (const key of ['proxy-providers', 'rule-providers'] as const) {
      const providers = out[key];
      if (!isPlainObject(providers)) continue;
      for (const provider of Object.values(providers)) {
        if (
          isPlainObject(provider) &&
          typeof provider.url === 'string' &&
          key === 'proxy-providers'
        ) {
          provider.url = redactUrl(provider.url);
        }
      }
    }
  }
  return stringify(out, { lineWidth: 0, aliasDuplicateObjects: false });
}
