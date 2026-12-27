/**
 * Convert share links to mihomo proxies. Browsers can use HTTP, HTTPS and SOCKS.
 * Convert the others completely enough for mihomo to use them after an export. See link-options.ts.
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
import { LinkOptions, pluginFields, protocolFields } from './link-options.ts';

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
  'anytls',
];

export type ShareLinkResult =
  /** Settings without a counterpart in mihomo, if there are any. */
  { ok: true; proxy: ProxyBase; unconverted?: string[] } | { ok: false; reason: string };

function converted(proxy: ProxyBase, options: LinkOptions): ShareLinkResult {
  const unconverted = options.unconverted();
  return { ok: true, proxy, ...(unconverted.length ? { unconverted } : {}) };
}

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
    udp: true,
  };
  const options = new LinkOptions(uri.query);
  Object.assign(proxy, pluginFields(options));
  return converted(proxy, options);
}

function parseVmess(line: string): ShareLinkResult {
  const body = line.slice('vmess://'.length);
  // Some clients use the form of VLESS links here too.
  const uri = body.includes('@') ? parseUri(line) : null;
  if (uri) {
    const { encryption, ...query } = uri.query;
    return parseGeneric({ ...uri, query }, 'vmess', { alterId: 0, cipher: encryption || 'auto' });
  }
  const decoded = decodeBase64Text(body.split('#')[0] ?? '');
  if (!decoded) return { ok: false, reason: coreMessage('Cannot decode the VMess link') };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: coreMessage('The VMess link does not contain JSON') };
  }
  const { ps, add, port: portText, id, aid, scy, net, type, tls, path, ...others } = data;
  const server = asString(add);
  const port = Number(portText);
  if (!server || !port)
    return { ok: false, reason: coreMessage('The VMess link is missing a server address or port') };
  // v2rayN reuses two names for gRPC and has its own name for the transport.
  const names = net === 'grpc' ? { serviceName: path, mode: type } : { path, headerType: type };
  const options = new LinkOptions({ ...others, ...names, type: net, security: tls });
  // The version of this format.
  options.take('v');
  const proxy: ProxyBase = {
    name: asString(ps) || fallbackName('vmess', server, port),
    type: 'vmess',
    server,
    port,
    uuid: asString(id),
    alterId: Number(aid ?? 0),
    cipher: asString(scy) || 'auto',
    ...protocolFields(options, 'vmess'),
  };
  return converted(proxy, options);
}

function parseGeneric(uri: ParsedUri, type: string, extra: object = {}): ShareLinkResult {
  const port = uri.port ?? (type === 'hysteria2' ? 443 : null);
  if (!uri.host || !port)
    return {
      ok: false,
      reason: coreMessage('The {0} link is missing a server address or port', type),
    };
  const { username = '', password } = splitUserinfo(uri.userinfo);
  const options = new LinkOptions(uri.query);
  const login =
    type === 'vless' || type === 'vmess'
      ? { uuid: username }
      : type === 'tuic'
        ? { uuid: username, password: password ?? '' }
        : { password: password === undefined ? username : `${username}:${password}` };
  const proxy: ProxyBase = {
    name: uri.fragment || fallbackName(type, uri.host, port),
    type,
    server: uri.host,
    port,
    ...login,
    ...extra,
    ...protocolFields(options, type),
  };
  return converted(proxy, options);
}

/** Hysteria 2 accepts several ports, such as `host:443,5000-6000`. Move them to the query as other clients do. */
function parseHysteria2(line: string): ShareLinkResult {
  const several = /^([^/]+\/\/[^/?#]*:)((\d+)[,-][\d,-]+)(?=[/?#]|$)/.exec(line);
  const uri = parseUri(
    several ? `${several[1]}${several[3]}${line.slice(several[0].length)}` : line,
  );
  if (!uri) return { ok: false, reason: coreMessage('Invalid link format') };
  if (several) uri.query.mport = several[2]!;
  return parseGeneric(uri, 'hysteria2');
}

/** Parse one share link, returning null for other input. */
export function parseShareLink(line: string): ShareLinkResult | null {
  const text = line.trim();
  const scheme = /^([a-z0-9+.-]+):\/\//i.exec(text)?.[1]?.toLowerCase();
  if (!scheme || !SHARE_LINK_SCHEMES.includes(scheme)) return null;
  if (scheme === 'vmess') return parseVmess(text);
  if (scheme === 'ss') return parseSs(text);
  if (scheme === 'hysteria2' || scheme === 'hy2') return parseHysteria2(text);
  const uri = parseUri(text);
  if (!uri) return { ok: false, reason: coreMessage('Invalid link format') };
  if (scheme === 'http' || scheme === 'https') return parseHttp(uri);
  if (scheme === 'socks' || scheme === 'socks5') return parseSocks(uri);
  return parseGeneric(uri, scheme);
}

/** Parse one proxy per line, by default a share link, and number duplicate names. */
export function parseShareLinks(
  text: string,
  parseLine: (line: string) => ShareLinkResult | null = parseShareLink,
): Result<ProxyBase[]> {
  const bag = new DiagnosticBag();
  const proxies: ProxyBase[] = [];
  const names = new Map<string, number>();
  const unconverted = new Set<string>();
  let partial = 0;
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim() || line.trim().startsWith('#')) return;
    const result = parseLine(line);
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
    if (result.unconverted) {
      partial++;
      result.unconverted.forEach((setting) => unconverted.add(setting));
    }
  });
  if (partial) {
    // One line for all links, because a subscription repeats the same settings for each of them.
    const settings = [...unconverted].join(', ');
    bag.warn(
      'link.partial',
      coreMessage(
        'Settings that Mihomo has no counterpart for: {0}. Links: {1}',
        settings,
        partial,
      ),
    );
  }
  return { value: proxies, diagnostics: bag.items };
}
