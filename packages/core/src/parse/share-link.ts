/**
 * Convert share links to mihomo proxies. Browsers can use HTTP, HTTPS and SOCKS.
 * Keep basic ss, vmess, vless, trojan, hysteria2 and tuic fields for export to mihomo.
 */
import { coreMessage } from '../i18n/messages.ts';
import { DiagnosticBag, type Result } from '../diagnostics.ts';
import type { ProxyBase } from '../model/types.ts';
import {
  asString,
  decodeBase64Text,
  looksLikeBase64,
  safeDecodeURIComponent,
} from '../util/text.ts';
import { parseUri, type ParsedUri } from '../util/uri.ts';

export const SHARE_LINK_SCHEMES = [
  'http',
  'https',
  'socks',
  'socks5',
  'ss',
  'vmess',
  'vless',
  'trojan',
  'hysteria2',
  'hy2',
  'tuic',
];

export type ShareLinkResult = { ok: true; proxy: ProxyBase } | { ok: false; reason: string };

function fallbackName(type: string, server: string, port: number | null | undefined): string {
  return `${type}-${server}:${port ?? ''}`;
}

function splitUserinfo(userinfo: string): { username?: string; password?: string } {
  if (!userinfo) return {};
  const colon = userinfo.indexOf(':');
  if (colon < 0) return { username: safeDecodeURIComponent(userinfo) };
  return {
    username: safeDecodeURIComponent(userinfo.slice(0, colon)),
    password: safeDecodeURIComponent(userinfo.slice(colon + 1)),
  };
}

function withCredentials(proxy: ProxyBase, credentials: { username?: string; password?: string }) {
  if (credentials.username) proxy.username = credentials.username;
  if (credentials.password) proxy.password = credentials.password;
  return proxy;
}

function parseHttp(uri: ParsedUri): ShareLinkResult {
  const tls = uri.scheme === 'https';
  const port = uri.port ?? (tls ? 443 : 80);
  if (!uri.host) return { ok: false, reason: coreMessage('Missing server address or hostname') };
  const proxy: ProxyBase = {
    name: uri.fragment || fallbackName(uri.scheme, uri.host, port),
    type: 'http',
    server: uri.host,
    port,
  };
  if (tls) proxy.tls = true;
  return { ok: true, proxy: withCredentials(proxy, splitUserinfo(uri.userinfo)) };
}

function parseSocks(uri: ParsedUri): ShareLinkResult {
  if (!uri.host || !uri.port)
    return { ok: false, reason: coreMessage('Missing server address or port') };
  // v2rayN format socks://base64(user:pass)@host:port
  let userinfo = uri.userinfo;
  if (userinfo && !userinfo.includes(':') && looksLikeBase64(userinfo)) {
    userinfo = decodeBase64Text(userinfo) ?? userinfo;
  }
  const proxy: ProxyBase = {
    name: uri.fragment || fallbackName('socks5', uri.host, uri.port),
    type: 'socks5',
    server: uri.host,
    port: uri.port,
  };
  return { ok: true, proxy: withCredentials(proxy, splitUserinfo(userinfo)) };
}

function parseSs(line: string): ShareLinkResult {
  const body = line.slice('ss://'.length);
  const hash = body.indexOf('#');
  const main = hash >= 0 ? body.slice(0, hash) : body;
  // Legacy ss://base64(method:password@host:port)#name encodes the @ as well.
  if (!main.includes('@')) {
    const decoded = decodeBase64Text(main.split('?')[0] ?? '');
    if (!decoded || !decoded.includes('@'))
      return { ok: false, reason: coreMessage('Cannot decode the SS link') };
    return parseSs(`ss://${decoded}${hash >= 0 ? body.slice(hash) : ''}`);
  }
  const uri = parseUri(line);
  if (!uri || !uri.host) return { ok: false, reason: coreMessage('Invalid SS link') };
  // SIP002 accepts base64(method:password) or percent-encoded text as userinfo.
  let userinfo = safeDecodeURIComponent(uri.userinfo);
  if (!userinfo.includes(':')) userinfo = decodeBase64Text(uri.userinfo) ?? userinfo;
  const colon = userinfo.indexOf(':');
  if (colon < 0 || !uri.port)
    return { ok: false, reason: coreMessage('The SS link is missing a cipher, password or port') };
  const proxy: ProxyBase = {
    name: uri.fragment || fallbackName('ss', uri.host, uri.port),
    type: 'ss',
    server: uri.host,
    port: uri.port,
    cipher: userinfo.slice(0, colon),
    password: userinfo.slice(colon + 1),
  };
  if (uri.query.plugin) proxy.plugin = uri.query.plugin.split(';')[0];
  return { ok: true, proxy };
}

function parseVmess(line: string): ShareLinkResult {
  const decoded = decodeBase64Text(line.slice('vmess://'.length).split('#')[0] ?? '');
  if (!decoded) return { ok: false, reason: coreMessage('Cannot decode the VMess link') };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: coreMessage('The VMess link does not contain JSON') };
  }
  const server = asString(data.add);
  const port = Number(data.port);
  if (!server || !port)
    return { ok: false, reason: coreMessage('The VMess link is missing a server address or port') };
  const proxy: ProxyBase = {
    name: asString(data.ps) || fallbackName('vmess', server, port),
    type: 'vmess',
    server,
    port,
    uuid: asString(data.id),
    alterId: Number(data.aid ?? 0),
    cipher: asString(data.scy) || 'auto',
  };
  if (data.net && data.net !== 'tcp') proxy.network = asString(data.net);
  if (data.tls === 'tls') proxy.tls = true;
  if (data.sni) proxy.servername = asString(data.sni);
  return { ok: true, proxy };
}

function parseGeneric(uri: ParsedUri, type: string): ShareLinkResult {
  if (!uri.host || !uri.port)
    return {
      ok: false,
      reason: coreMessage('The {0} link is missing a server address or port', type),
    };
  const proxy: ProxyBase = {
    name: uri.fragment || fallbackName(type, uri.host, uri.port),
    type,
    server: uri.host,
    port: uri.port,
  };
  const info = splitUserinfo(uri.userinfo);
  if (type === 'trojan' || type === 'hysteria2') {
    proxy.password = info.password ? `${info.username}:${info.password}` : (info.username ?? '');
  } else if (type === 'vless') {
    proxy.uuid = info.username ?? '';
  } else if (type === 'tuic') {
    proxy.uuid = info.username ?? '';
    proxy.password = info.password ?? '';
  }
  if (uri.query.sni) proxy.sni = uri.query.sni;
  if (uri.query.security === 'tls' || uri.query.security === 'reality') proxy.tls = true;
  if (uri.query.type && uri.query.type !== 'tcp') proxy.network = uri.query.type;
  return { ok: true, proxy };
}

/** Parse one share link, returning null for other input. */
export function parseShareLink(line: string): ShareLinkResult | null {
  const text = line.trim();
  const scheme = /^([a-z0-9+.-]+):\/\//i.exec(text)?.[1]?.toLowerCase();
  if (!scheme || !SHARE_LINK_SCHEMES.includes(scheme)) return null;
  if (scheme === 'vmess') return parseVmess(text);
  if (scheme === 'ss') return parseSs(text);
  const uri = parseUri(text);
  if (!uri) return { ok: false, reason: coreMessage('Invalid link format') };
  if (scheme === 'http' || scheme === 'https') return parseHttp(uri);
  if (scheme === 'socks' || scheme === 'socks5') return parseSocks(uri);
  if (scheme === 'hy2') return parseGeneric(uri, 'hysteria2');
  return parseGeneric(uri, scheme);
}

/** Parse one share link per line and number duplicate names. */
export function parseShareLinks(text: string): Result<ProxyBase[]> {
  const bag = new DiagnosticBag();
  const proxies: ProxyBase[] = [];
  const names = new Map<string, number>();
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim() || line.trim().startsWith('#')) return;
    const result = parseShareLink(line);
    const path = coreMessage('Line {0}', index + 1);
    if (!result) {
      bag.warn('link.unknown', coreMessage('Skipped an unrecognized line'), path);
      return;
    }
    if (!result.ok) {
      bag.warn('link.invalid', result.reason, path);
      return;
    }
    const base = result.proxy.name;
    const count = names.get(base) ?? 0;
    names.set(base, count + 1);
    if (count > 0) result.proxy.name = `${base} ${count + 1}`;
    proxies.push(result.proxy);
  });
  return { value: proxies, diagnostics: bag.items };
}
