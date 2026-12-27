import { isHostname, normalizeHost, parseCidr, parseDomainPattern } from '@proxyhelper/core';

/**
 * Read one site from typed or pasted text. Accept a URL, a port, a leading wildcard or an internationalized name.
 * Return null if the text does not name a single host that browsers accept in match patterns.
 */
export function siteHost(text: string): string | null {
  const site = text.trim();
  // A URL parser would read a network such as 10.0.0.0/8 as a host and a path.
  if (/^[\d.]+\/\d+$/.test(site)) return null;
  const address = site.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[*+]?\./, '');
  try {
    const host = normalizeHost(new URL(`http://${address}`).hostname);
    return isHostname(host) ? host : null;
  } catch {
    return null;
  }
}

/** Read one bypass entry. Accept domains, wildcards and networks, and reduce a pasted URL to its host. */
export function bypassEntry(text: string): string | null {
  const entry = text.trim().toLowerCase();
  if (entry === '<local>' || parseCidr(entry)) return entry;
  const pattern = parseDomainPattern(entry);
  if (pattern && pattern.kind !== 'regex') return entry;
  return entry.includes('*') ? null : siteHost(entry);
}
