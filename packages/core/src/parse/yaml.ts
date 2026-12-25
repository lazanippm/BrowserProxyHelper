import { coreMessage } from '../i18n/messages.ts';
import { parseDocument } from 'yaml';
import { DiagnosticBag, type Result } from '../diagnostics.ts';
import type { MihomoConfig, ProxyBase, ProxyGroup } from '../model/types.ts';
import { asString } from '../util/text.ts';

/** Size limit for subscription and config text in characters, approximating bytes. */
export const MAX_CONFIG_CHARS = 16 * 1024 * 1024;
/** Bound alias expansion to guard against exponential growth (ARCHITECTURE §11). */
const MAX_ALIAS_COUNT = 5000;

/** Parse YAML with anchors, aliases and the << merge key common in mihomo configs. */
export function parseYaml(text: string): Result<unknown> {
  const bag = new DiagnosticBag();
  if (text.length > MAX_CONFIG_CHARS) {
    bag.error(
      'yaml.too-large',
      coreMessage(
        'The input contains {0} characters and exceeds the limit of {1}',
        text.length,
        MAX_CONFIG_CHARS,
      ),
    );
    return { value: null, diagnostics: bag.items };
  }
  const doc = parseDocument(text, { merge: true, uniqueKeys: false, prettyErrors: true });
  for (const error of doc.errors) {
    const line = error.linePos?.[0]?.line;
    bag.error(
      'yaml.syntax',
      coreMessage('YAML syntax error — {0}', error.message.split('\n')[0]),
      line ? coreMessage('Line {0}', line) : undefined,
    );
  }
  if (doc.errors.length) return { value: null, diagnostics: bag.items };
  try {
    return {
      value: doc.toJS({ maxAliasCount: MAX_ALIAS_COUNT }) as unknown,
      diagnostics: bag.items,
    };
  } catch (error) {
    bag.error(
      'yaml.alias',
      coreMessage(
        'Could not expand YAML aliases — {0}',
        error instanceof Error ? error.message : String(error),
      ),
    );
    return { value: null, diagnostics: bag.items };
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const BUILTIN_NAMES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'PASS-RULE',
  'COMPATIBLE',
  'GLOBAL',
]);

/**
 * Validate and normalize the basic structure. Report and drop unusable entries while preserving unknown fields.
 * The resolver checks cross-references such as group members and rule targets.
 */
export function parseClashConfig(text: string): Result<MihomoConfig | null> {
  const parsed = parseYaml(text);
  const bag = new DiagnosticBag();
  bag.merge(parsed.diagnostics);
  if (parsed.value === null || parsed.value === undefined) {
    if (!bag.hasErrors) bag.error('config.empty', coreMessage('The configuration is empty'));
    return { value: null, diagnostics: bag.items };
  }
  if (!isPlainObject(parsed.value)) {
    bag.error('config.not-object', coreMessage('The root of the configuration must be a mapping'));
    return { value: null, diagnostics: bag.items };
  }
  const config = normalizeConfig(parsed.value, bag);
  return { value: config, diagnostics: bag.items };
}

export function normalizeConfig(raw: Record<string, unknown>, bag: DiagnosticBag): MihomoConfig {
  const config: MihomoConfig = { ...raw };

  if (raw.proxies !== undefined) {
    config.proxies = normalizeProxies(raw.proxies, 'proxies', bag);
  }

  if (raw['proxy-groups'] !== undefined) {
    if (!Array.isArray(raw['proxy-groups'])) {
      bag.error(
        'config.groups-not-array',
        coreMessage('proxy-groups must be an array'),
        'proxy-groups',
      );
      delete config['proxy-groups'];
    } else {
      const seen = new Set<string>();
      const groups: ProxyGroup[] = [];
      raw['proxy-groups'].forEach((item, index) => {
        const path = `proxy-groups[${index}]`;
        if (
          !isPlainObject(item) ||
          typeof item.name !== 'string' ||
          typeof item.type !== 'string'
        ) {
          bag.error('group.invalid', coreMessage('Proxy groups require both name and type'), path);
          return;
        }
        if (seen.has(item.name) || BUILTIN_NAMES.has(item.name)) {
          bag.error(
            'group.duplicate-name',
            coreMessage(
              'Group name {0} is a duplicate or conflicts with a built-in outbound',
              item.name,
            ),
            path,
          );
          return;
        }
        seen.add(item.name);
        const group: ProxyGroup = { ...(item as ProxyGroup) };
        for (const key of ['proxies', 'use'] as const) {
          if (group[key] !== undefined) {
            group[key] = Array.isArray(group[key]) ? group[key].map((v) => String(v)) : [];
          }
        }
        groups.push(group);
      });
      config['proxy-groups'] = groups;
    }
  }

  if (raw.rules !== undefined) {
    if (!Array.isArray(raw.rules)) {
      bag.error('config.rules-not-array', coreMessage('rules must be an array'), 'rules');
      delete config.rules;
    } else {
      config.rules = raw.rules.map((r) => String(r));
    }
  }

  for (const key of ['rule-providers', 'proxy-providers', 'x-proxyhelper'] as const) {
    if (raw[key] !== undefined && !isPlainObject(raw[key])) {
      bag.error('config.not-object-field', coreMessage('{0} must be a mapping', key), key);
      delete config[key];
    }
  }

  if (raw.mode !== undefined) {
    const mode = asString(raw.mode).toLowerCase();
    if (mode === 'rule' || mode === 'global' || mode === 'direct') config.mode = mode;
    else {
      bag.warn(
        'config.mode-invalid',
        coreMessage('Unknown mode {0}. Using rule mode.', asString(raw.mode)),
        'mode',
      );
      config.mode = 'rule';
    }
  }
  return config;
}

/** Require name and type, convert ports to numbers and keep the first of each duplicate name. */
export function normalizeProxies(
  value: unknown,
  pathPrefix: string,
  bag: DiagnosticBag,
): ProxyBase[] {
  if (!Array.isArray(value)) {
    bag.error(
      'config.proxies-not-array',
      coreMessage('{0} must be an array', pathPrefix),
      pathPrefix,
    );
    return [];
  }
  const seen = new Set<string>();
  const proxies: ProxyBase[] = [];
  value.forEach((item, index) => {
    const path = `${pathPrefix}[${index}]`;
    if (!isPlainObject(item) || item.name === undefined || typeof item.type !== 'string') {
      bag.error('proxy.invalid', coreMessage('Proxies require both name and type'), path);
      return;
    }
    const name = asString(item.name);
    if (seen.has(name) || BUILTIN_NAMES.has(name)) {
      bag.warn(
        'proxy.duplicate-name',
        coreMessage(
          'Skipped proxy {0} because the name is a duplicate or conflicts with a built-in outbound',
          name,
        ),
        path,
      );
      return;
    }
    seen.add(name);
    const proxy: ProxyBase = { ...(item as ProxyBase), name, type: item.type.toLowerCase() };
    if (proxy.port !== undefined) proxy.port = Number(proxy.port);
    if (typeof proxy.tls === 'string') proxy.tls = proxy.tls === 'true';
    proxies.push(proxy);
  });
  return proxies;
}

export function isBuiltinOutbound(name: string): boolean {
  return BUILTIN_NAMES.has(name);
}
