/**
 * Convert the runtime's PAC result (e.g. `HTTPS a:443; PROXY b:80; DIRECT`) into a list of
 * ProxyInfo objects for Firefox proxy.onRequest. These pure functions need no browser APIs.
 */

export interface ProxyInfo {
  type: 'direct' | 'http' | 'https' | 'socks';
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  /** Let the SOCKS proxy resolve hostnames to avoid local DNS queries, as in Chromium SOCKS5. */
  proxyDNS?: boolean;
  /** Send this Proxy-Authorization header when connecting to HTTP or HTTPS proxies (ADR-023). */
  proxyAuthorizationHeader?: string;
}

export interface Endpoint {
  type: ProxyInfo['type'];
  host: string;
  port: number;
}

const KINDS: Record<string, ProxyInfo['type']> = {
  PROXY: 'http',
  HTTP: 'http',
  HTTPS: 'https',
  SOCKS5: 'socks',
  SOCKS: 'socks',
};

/** Parse one PAC entry or return null for an unknown entry. */
export function parseEntry(entry: string): Endpoint | { type: 'direct' } | null {
  const text = entry.trim();
  if (/^DIRECT$/i.test(text)) return { type: 'direct' };
  const match = /^([A-Z0-9]+)\s+(\[[^\]]+\]|[^\s:]+):(\d+)$/i.exec(text);
  if (!match) return null;
  const type = KINDS[match[1]!.toUpperCase()];
  if (!type) return null;
  const host = match[2]!.startsWith('[') ? match[2]!.slice(1, -1) : match[2]!;
  return { type, host, port: Number(match[3]) };
}

/** Preserve PAC failover order in the ProxyInfo list. Use DIRECT if no entry is recognized. */
export function toProxyInfo(
  result: string,
  credentials: (host: string, port: number) => { username: string; password: string } | undefined,
): ProxyInfo[] {
  const out: ProxyInfo[] = [];
  for (const entry of result.split(';')) {
    const parsed = parseEntry(entry);
    if (!parsed) continue;
    if (parsed.type === 'direct') {
      out.push({ type: 'direct' });
      continue;
    }
    const info: ProxyInfo = { type: parsed.type, host: parsed.host, port: parsed.port };
    const credential = credentials(parsed.host.toLowerCase(), parsed.port);
    if (parsed.type === 'socks') {
      info.proxyDNS = true;
      // Firefox accepts SOCKS5 credentials only through ProxyInfo.
      if (credential) {
        info.username = credential.username;
        info.password = credential.password;
      }
    } else if (credential) {
      // Send credentials up front for proxies that return 403 without a 407 challenge (ADR-023).
      info.proxyAuthorizationHeader = basicAuthorization(credential.username, credential.password);
    }
    out.push(info);
  }
  return out.length ? out : [{ type: 'direct' }];
}

/** Encode `Basic base64(username:password)` using UTF-8, as Chromium and mihomo do. */
export function basicAuthorization(username: string, password: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(`${username}:${password}`)) {
    binary += String.fromCharCode(byte);
  }
  return `Basic ${btoa(binary)}`;
}

/** Deduplicate endpoints, lowercase hosts and strip IPv6 brackets before prefetching credentials on each update. */
export function proxyEndpoints(table: unknown): Array<{ host: string; port: number }> {
  const found = new Map<string, { host: string; port: number }>();
  const pattern = /\b(?:PROXY|HTTPS?|SOCKS5?) (\[[^\]]+\]|[^\s:;"]+):(\d+)/g;
  for (const entry of JSON.stringify(table).matchAll(pattern)) {
    const raw = entry[1]!;
    const host = (raw.startsWith('[') ? raw.slice(1, -1) : raw).toLowerCase();
    const port = Number(entry[2]);
    found.set(`${host}:${port}`, { host, port });
  }
  return [...found.values()];
}

/** Extract the host for the routing runtime and strip IPv6 brackets. */
export function hostOfUrl(url: string): string {
  try {
    const host = new URL(url).hostname;
    return host.startsWith('[') ? host.slice(1, -1) : host;
  } catch {
    return '';
  }
}
