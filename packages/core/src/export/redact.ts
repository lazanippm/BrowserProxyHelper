/**
 * Mask credentials in a configuration before sharing it (COMPAT §2).
 * Walk the whole document because secrets also appear in transport options, provider headers, inline
 * payloads and core settings the extension ignores. Keep names, servers and rules readable.
 */
import type { MihomoConfig } from '../model/types.ts';
import { isPlainObject } from '../parse/yaml.ts';

export const REDACTED = '******';

/** Match the last words of a field name, so `obfs-password` and `external-controller-secret` count. */
const SECRET_KEY =
  /(^|-)(password|passwd|passphrase|pwd|secret|token|uuid|psk|auth|auth-str|authorization|authentication|credentials?|cookie|username|protocol-param|obfs-param|short-id|(auth|api|access|private|secret|pre-shared)-key)$/;

/** Fields that hold a secret only for particular proxy types. */
const SECRET_BY_TYPE: Record<string, string> = { hysteria: 'obfs', sudoku: 'key' };

const HEADER_KEY = /(^|-)headers?$/;
const SAFE_HEADERS = new Set(['host', 'user-agent', 'accept', 'content-type']);

/** Schemes that encode the credentials and the server together. */
const OPAQUE_SCHEMES = new Set(['ss', 'ssr', 'vmess']);

/** Public hosts whose paths identify an open list. Private files there carry their token in the query. */
const PUBLIC_LIST_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'fastly.jsdelivr.net',
  'gcore.jsdelivr.net',
  'testingcf.jsdelivr.net',
  'raw.githubusercontent.com',
  'github.com',
]);

/** Well-known paths shared by all users of a service. Other paths may identify an account. */
const PUBLIC_PATHS = new Set([
  '',
  '/',
  '/generate_204',
  '/gen_204',
  '/cdn-cgi/trace',
  '/connecttest.txt',
  '/dns-query',
  '/hotspot-detect.html',
  '/success.txt',
]);

/** Convert camelCase and snake_case field names to kebab case. */
function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

/** Drop credentials and mask the parts of a URL that can carry a token. */
export function redactUrl(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(.*)$/is.exec(url);
  if (!m) return REDACTED;
  const [, scheme = '', authority = '', path = '', rest = ''] = m;
  if (OPAQUE_SCHEMES.has(scheme.toLowerCase())) return `${scheme}://${REDACTED}`;
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  const origin = `${scheme}://${host}`;
  if (!PUBLIC_PATHS.has(path) && !PUBLIC_LIST_HOSTS.has(host.toLowerCase())) {
    return `${origin}/${REDACTED}`;
  }
  return `${origin}${path}${rest ? `${rest[0]}${REDACTED}` : ''}`;
}

/** Redact links anywhere in the text, such as a renewal link in a proxy name. */
function redactLinks(text: string): string {
  // An apostrophe is legal in both user info and the path. Stopping there can expose the rest.
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"<>]+/gi, redactUrl);
}

/** Mask every value below a sensitive field. Keep empty values and switches such as `auth: false`. */
function mask(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mask);
  if (isPlainObject(value)) return mapValues(value, mask);
  return (typeof value === 'string' && value !== '') || typeof value === 'number'
    ? REDACTED
    : value;
}

function mapValues(
  object: Record<string, unknown>,
  change: (value: unknown, key: string) => unknown,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(object).map(([key, value]) => [key, change(value, key)]),
  );
}

function redactObject(object: Record<string, unknown>, keepRules: (v: unknown) => unknown) {
  const typeSecret = SECRET_BY_TYPE[typeof object.type === 'string' ? object.type : ''];
  return mapValues(object, (value, rawKey) => {
    const key = normalizeKey(rawKey);
    if (SECRET_KEY.test(key) || rawKey === typeSecret) return mask(value);
    // Read a URL field as a single value, even if it contains spaces or punctuation.
    if ((key === 'url' || key.endsWith('-url')) && typeof value === 'string') {
      return value ? redactUrl(value.trim()) : value;
    }
    // Relative transport paths can carry credentials in path segments, queries or fragments.
    if (key === 'path' || key.endsWith('-path')) return mask(value);
    if (HEADER_KEY.test(key) && isPlainObject(value)) {
      return mapValues(value, (v, name) =>
        SAFE_HEADERS.has(name.toLowerCase()) ? redactValue(v, keepRules) : mask(v),
      );
    }
    // Listener users can map a UUID or name to its password.
    if (key === 'users' && isPlainObject(value)) return { [REDACTED]: REDACTED };
    if (key === 'rules' || key === 'sub-rules') return keepRules(value);
    return redactValue(value, keepRules, key === 'payload');
  });
}

function redactValue(
  value: unknown,
  keepRules: (v: unknown) => unknown,
  isPayload = false,
): unknown {
  // Payloads hold proxies or rule conditions. Conditions may contain URL patterns.
  if (typeof value === 'string') return isPayload ? value : redactLinks(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, keepRules, isPayload));
  if (isPlainObject(value)) return redactObject(value, keepRules);
  return value;
}

/** Return a copy with credentials, tokens and private links masked. */
export function redactConfig(config: MihomoConfig): MihomoConfig {
  // Rules can contain URL patterns, so change only references to names that contain a link.
  const inline = Object.values(config['proxy-providers'] ?? {}).flatMap((provider) =>
    Array.isArray(provider?.payload)
      ? provider.payload.filter((proxy) => typeof proxy?.name === 'string')
      : [],
  );
  const renamed = [...(config.proxies ?? []), ...(config['proxy-groups'] ?? []), ...inline]
    .map(({ name }) => [name, redactLinks(name)] as const)
    .filter(([name, next]) => name !== next);
  const keepRules = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return renamed.reduce((text, [name, next]) => text.replaceAll(name, next), value);
    }
    if (Array.isArray(value)) return value.map(keepRules);
    return isPlainObject(value) ? mapValues(value, keepRules) : value;
  };
  return redactObject(config, keepRules);
}
