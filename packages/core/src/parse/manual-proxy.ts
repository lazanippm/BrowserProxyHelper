/**
 * Check proxies entered by hand and split pasted addresses into fields.
 * The form and the background share these checks so invalid input never reaches storage.
 */
import { coreMessage } from '../i18n/messages.ts';
import type { ProxyBase } from '../model/types.ts';
import { parseIPv4, parseIPv6 } from '../util/ip.ts';
import { parseShareLink, type ShareLinkResult } from './share-link.ts';

export type ManualProxyField = 'server' | 'port' | 'name';

export type ManualProxyCheck =
  { ok: true; proxy: ProxyBase } | { ok: false; field: ManualProxyField; reason: string };

const HOST_NAME = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*\.?$/i;

function normalizeServer(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const server = value.trim().replace(/^\[(.*)\]$/, '$1');
  if (/^[\d.]+$/.test(server)) return parseIPv4(server) === null ? null : server;
  return HOST_NAME.test(server) || parseIPv6(server) ? server : null;
}

/** Return a proxy with trimmed fields and a name, or the first field that needs attention. */
export function checkManualProxy(input: ProxyBase, others: readonly ProxyBase[]): ManualProxyCheck {
  const server = normalizeServer(input.server);
  if (!server) {
    return {
      ok: false,
      field: 'server',
      reason: coreMessage('Enter a host name or IP address, such as proxy.example.com'),
    };
  }
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      ok: false,
      field: 'port',
      reason: coreMessage('Enter a port number from 1 to 65535'),
    };
  }
  const name = String(input.name ?? '').trim() || `${server}:${port}`;
  if (others.some((proxy) => proxy.name === name)) {
    return {
      ok: false,
      field: 'name',
      reason: coreMessage('Another manual proxy is already named {0}', name),
    };
  }
  return { ok: true, proxy: { ...input, name, server, port } };
}

/** Protocols of manual proxies. An HTTPS proxy is an HTTP proxy with TLS. */
export type ManualProxyType = 'http' | 'https' | 'socks5';

/**
 * Read one line of a proxy list: a share link, or an address in any form that parseProxyAddress accepts. An
 * address does not state its protocol. Return null for anything else.
 */
export function parseProxyLine(line: string, plainType: ManualProxyType): ShareLinkResult | null {
  const link = parseShareLink(line);
  if (link) return link;
  const address = parseProxyAddress(line);
  if (!address) return null;
  const type = plainType === 'socks5' ? 'socks5' : 'http';
  return checkManualProxy(
    { ...address, type, ...(plainType === 'https' ? { tls: true } : {}) },
    [],
  );
}

/**
 * Read an address pasted into the server field. Accept share links, host:port, user:pass@host:port
 * and the host:port:user:pass lists many providers use. Leave type and name empty if the text does
 * not state them. Return null for a plain host.
 */
export function parseProxyAddress(text: string): ProxyBase | null {
  const value = text.trim();
  if (value.includes('://')) {
    const link = parseShareLink(value);
    if (!link?.ok) return null;
    // Without a fragment the parser makes up a name. Leave it to the form instead.
    return value.includes('#') || value.startsWith('vmess://')
      ? link.proxy
      : { ...link.proxy, name: '' };
  }
  const parts = /^(\[[^\]]+\]|[^:\s]+):(\d{1,5})(?::([^:\s]+):(\S+))?$/.exec(value);
  // A four-field address may contain an email or an @ in its password.
  if (!parts && value.includes('@')) {
    const link = parseProxyAddress(`http://${value}`);
    return link && { ...link, name: '', type: '' };
  }
  if (!parts) return null;
  const proxy: ProxyBase = {
    name: '',
    type: '',
    server: parts[1]!.replace(/^\[(.*)\]$/, '$1'),
    port: Number(parts[2]),
  };
  if (parts[3]) proxy.username = parts[3];
  if (parts[4]) proxy.password = parts[4];
  return proxy;
}
