/**
 * Convert the runtime's PAC result (e.g. `HTTPS a:443; PROXY b:80; DIRECT`) into a list of
 * ProxyInfo objects for Firefox proxy.onRequest. These pure functions need no browser APIs.
 */

import { fnv1a } from '@proxyhelper/core';
import type { HttpHeader } from './types.ts';

export interface ProxyInfo {
  type: 'direct' | 'http' | 'https' | 'socks';
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  /** Let the SOCKS proxy resolve hostnames to avoid local DNS queries, as in Chromium SOCKS5. */
  proxyDNS?: boolean;
  /** Proxy-Authorization for proxies with TLS. Firefox 162 ignores it for other HTTP proxies (ADR-023). */
  proxyAuthorizationHeader?: string;
  /** Firefox otherwise uses an open tunnel again after its login has changed. */
  connectionIsolationKey?: string;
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
    if (credential) {
      info.connectionIsolationKey = fnv1a(`${credential.username}\n${credential.password}`);
    }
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

/**
 * Give an HTTP or HTTPS proxy its credentials, or return undefined to leave the request alone. Firefox uses
 * proxyAuthorizationHeader only for proxies with TLS. Remove an existing header, so that a request repeated through
 * another route never carries the credentials of the previous proxy.
 */
export function withProxyAuthorization(
  headers: HttpHeader[],
  proxy: { type: string; host: string; port: number } | null | undefined,
  credentials: (host: string, port: number) => { username: string; password: string } | undefined,
): HttpHeader[] | undefined {
  const out = headers.filter((header) => header.name.toLowerCase() !== 'proxy-authorization');
  const credential =
    proxy?.type === 'http' || proxy?.type === 'https'
      ? credentials(proxy.host.toLowerCase(), proxy.port)
      : undefined;
  if (credential) {
    const value = basicAuthorization(credential.username, credential.password);
    out.push({ name: 'Proxy-Authorization', value });
  }
  return credential || out.length < headers.length ? out : undefined;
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
