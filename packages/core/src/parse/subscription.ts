/**
 * Detect subscription formats and parse response headers (COMPAT §3.8).
 * - Clash YAML with proxies, proxy-groups or rules
 * - Base64-encoded share links in v2rayN format
 * - Plain text share links
 * - Reject HTML, typically an error or login page.
 */
import { coreMessage } from '../i18n/messages.ts';
import { DiagnosticBag, type Result } from '../diagnostics.ts';
import type { MihomoConfig, ProxyBase, SubscriptionUserinfo } from '../model/types.ts';
import {
  decodeBase64Text,
  looksLikeBase64,
  safeDecodeURIComponent,
  stripBom,
} from '../util/text.ts';
import { parseShareLinks } from './share-link.ts';
import { parseRuleLine } from './rule.ts';
import { isPlainObject, normalizeConfig, normalizeProxies, parseYaml } from './yaml.ts';

export type SubscriptionFormat = 'clash' | 'base64-links' | 'links' | 'html' | 'empty' | 'unknown';

export interface ParsedSubscription {
  format: SubscriptionFormat;
  /** Full configuration for Clash subscriptions. */
  config: MihomoConfig | null;
  /** Proxies from share links. Empty for Clash configurations. */
  proxies: ProxyBase[];
}

const LINK_LINE = /^[a-z0-9+.-]+:\/\//im;
const CLASH_KEY = /^(proxies|proxy-groups|proxy-providers|rules)\s*:/m;

/** Preserve other protocols for inspection, but reject incomplete browser endpoints. */
export function hasProxyContent(proxies: ProxyBase[]): boolean {
  return proxies.some(({ name, type, server, port }) => {
    if (!name.trim() || !type.trim()) return false;
    if (type !== 'http' && type !== 'socks5') return true;
    return (
      typeof server === 'string' &&
      server.trim().length > 0 &&
      typeof port === 'number' &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65535
    );
  });
}

/** A normalized object can be empty after parsing errors. Keep meaningful partial and rules-only profiles. */
export function hasProfileContent({ config, proxies }: ParsedSubscription): boolean {
  if (!config) return hasProxyContent(proxies);
  if (hasProxyContent(config.proxies ?? [])) return true;
  if (config.rules?.some((line) => parseRuleLine(line).ok)) return true;
  if (
    config['proxy-groups']?.some(
      (group) =>
        group.name.trim() &&
        group.type.trim() &&
        (group.proxies?.length ||
          group.use?.length ||
          group['include-all'] ||
          group['include-all-proxies'] ||
          group['include-all-providers'] ||
          group['empty-fallback']),
    )
  )
    return true;
  return Object.values(config['proxy-providers'] ?? {}).some(
    (provider) =>
      isPlainObject(provider) &&
      ((typeof provider.url === 'string' && /^https?:\/\/\S+/i.test(provider.url)) ||
        (provider.type === 'inline' &&
          hasProxyContent(normalizeProxies(provider.payload, 'payload', new DiagnosticBag()))) ||
        (provider.type === 'file' && typeof provider.path === 'string' && provider.path.trim())),
  );
}

export function parseSubscription(text: string): Result<ParsedSubscription> {
  const bag = new DiagnosticBag();
  const trimmed = stripBom(text).trim();
  const empty: ParsedSubscription = { format: 'empty', config: null, proxies: [] };
  if (!trimmed) {
    bag.error('subscription.empty', coreMessage('The subscription is empty'));
    return { value: empty, diagnostics: bag.items };
  }
  if (/^<(!doctype|html|head|body)\b/i.test(trimmed)) {
    bag.error(
      'subscription.html',
      coreMessage(
        'The subscription returned a web page. The link may have expired, require a login or be blocked.',
      ),
    );
    return { value: { ...empty, format: 'html' }, diagnostics: bag.items };
  }

  // Plain text share links
  if (LINK_LINE.test(trimmed.split(/\r?\n/)[0] ?? '')) {
    const links = parseShareLinks(trimmed);
    bag.merge(links.diagnostics);
    return {
      value: { format: 'links', config: null, proxies: links.value },
      diagnostics: bag.items,
    };
  }

  // Base64-encoded share links
  if (looksLikeBase64(trimmed)) {
    const decoded = decodeBase64Text(trimmed);
    if (decoded && LINK_LINE.test(decoded)) {
      const links = parseShareLinks(decoded);
      bag.merge(links.diagnostics);
      return {
        value: { format: 'base64-links', config: null, proxies: links.value },
        diagnostics: bag.items,
      };
    }
  }

  // Clash YAML
  const yaml = parseYaml(trimmed);
  if (isPlainObject(yaml.value)) {
    const raw = yaml.value;
    if ('proxies' in raw || 'proxy-groups' in raw || 'rules' in raw || 'proxy-providers' in raw) {
      bag.merge(yaml.diagnostics);
      const config = normalizeConfig(raw, bag);
      return { value: { format: 'clash', config, proxies: [] }, diagnostics: bag.items };
    }
  }

  // Point to the broken line when the text is clearly a Clash configuration.
  if (CLASH_KEY.test(trimmed) && yaml.diagnostics.some((d) => d.level === 'error')) {
    bag.merge(yaml.diagnostics);
    return { value: { ...empty, format: 'unknown' }, diagnostics: bag.items };
  }

  bag.error(
    'subscription.unknown-format',
    coreMessage(
      'Unrecognized subscription format. Expected a Clash configuration or a list of share links.',
    ),
  );
  bag.merge(yaml.diagnostics.filter((d) => d.level !== 'error'));
  return { value: { ...empty, format: 'unknown' }, diagnostics: bag.items };
}

/** `upload=123; download=456; total=789; expire=1700000000` */
export function parseUserinfo(header: string | null | undefined): SubscriptionUserinfo | null {
  if (!header) return null;
  const info: SubscriptionUserinfo = {};
  for (const part of header.split(';')) {
    const [key = '', value = ''] = part.split('=').map((s) => s.trim());
    const number = Number(value);
    if (!Number.isFinite(number)) continue;
    if (key === 'upload' || key === 'download' || key === 'total' || key === 'expire') {
      info[key] = number;
    }
  }
  return Object.keys(info).length ? info : null;
}

/** Convert the profile-update-interval header from hours to seconds. */
export function parseUpdateInterval(header: string | null | undefined): number | null {
  const hours = Number(header);
  return Number.isFinite(hours) && hours > 0 ? Math.round(hours * 3600) : null;
}

/** Extract the filename from Content-Disposition, including RFC 5987 UTF-8 parameters. */
export function parseContentDispositionName(header: string | null | undefined): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*(?:utf-8|UTF-8)''([^;]+)/.exec(header);
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  const raw = extended ? safeDecodeURIComponent(extended[1]!) : plain?.[1];
  if (!raw) return null;
  return raw.trim().replace(/\.(ya?ml|txt|conf)$/i, '') || null;
}
