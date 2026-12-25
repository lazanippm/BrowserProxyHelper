import { getDomain } from 'tldts';
import { globToRegexSource } from './regex.ts';

/** Lowercase the host and strip a trailing dot and any IPv6 brackets. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

/** Return the registrable domain (e.g. bbc.co.uk for www.bbc.co.uk) or the original host for IPs and unknowns. */
export function registrableDomain(host: string): string {
  const h = normalizeHost(host);
  return getDomain(h, { allowPrivateDomains: false }) ?? h;
}

/**
 * Clash domain patterns for domain providers and bypass lists follow mihomo conventions.
 * - +.a.com matches a.com and all its subdomains.
 * - .a.com matches subdomains only.
 * - *.a.com matches exactly one subdomain level.
 * - * matches single-label names such as localhost.
 * - Convert * in other positions to a regular expression.
 * - Match plain domain names exactly.
 */
export type DomainPattern =
  | { kind: 'exact'; value: string }
  | { kind: 'suffix'; value: string }
  | { kind: 'subdomain'; value: string }
  | { kind: 'one-level'; value: string }
  | { kind: 'plain-host' }
  | { kind: 'regex'; source: string };

export function parseDomainPattern(raw: string): DomainPattern | null {
  const text = raw.trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  if (text === '*') return { kind: 'plain-host' };
  if (text.startsWith('+.'))
    return valid(text.slice(2)) ? { kind: 'suffix', value: text.slice(2) } : null;
  if (text.startsWith('*.') && !text.slice(2).includes('*')) {
    return valid(text.slice(2)) ? { kind: 'one-level', value: text.slice(2) } : null;
  }
  if (text.startsWith('.') && !text.includes('*')) {
    return valid(text.slice(1)) ? { kind: 'subdomain', value: text.slice(1) } : null;
  }
  if (text.includes('*')) {
    // Each Clash wildcard matches one label.
    const source = globToRegexSource(text).replace(/\.\*/g, '[^.]+');
    return { kind: 'regex', source };
  }
  return valid(text) ? { kind: 'exact', value: text } : null;
}

function valid(domain: string): boolean {
  return /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(domain);
}

/** Check for ASCII-only hosts. Internationalized names must use Punycode. */
export function isAsciiDomain(domain: string): boolean {
  return /^[\x21-\x7e]+$/.test(domain);
}
