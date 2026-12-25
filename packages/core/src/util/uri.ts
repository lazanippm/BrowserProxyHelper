import { safeDecodeURIComponent } from './text.ts';

/** Parse scheme://[userinfo@]host[:port][/path][?query][#fragment] without relying on the URL class. */
export interface ParsedUri {
  scheme: string;
  /** Raw userinfo before decoding. */
  userinfo: string;
  host: string;
  port: number | null;
  path: string;
  query: Record<string, string>;
  /** Decoded fragment, usually the proxy name in a share link. */
  fragment: string;
}

export function parseUri(text: string): ParsedUri | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(
    text.trim(),
  );
  if (!m) return null;
  const authority = m[2] ?? '';
  const at = authority.lastIndexOf('@');
  const userinfo = at >= 0 ? authority.slice(0, at) : '';
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;

  let host: string;
  let portText: string | undefined;
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(hostPort);
  if (v6) {
    host = v6[1]!;
    portText = v6[2];
  } else {
    const colon = hostPort.lastIndexOf(':');
    if (colon >= 0 && /^\d*$/.test(hostPort.slice(colon + 1))) {
      host = hostPort.slice(0, colon);
      portText = hostPort.slice(colon + 1) || undefined;
    } else {
      host = hostPort;
    }
  }
  const port = portText === undefined ? null : Number(portText);
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) return null;

  const query: Record<string, string> = {};
  for (const pair of (m[4] ?? '').split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = safeDecodeURIComponent(eq >= 0 ? pair.slice(0, eq) : pair);
    query[key] = safeDecodeURIComponent((eq >= 0 ? pair.slice(eq + 1) : '').replace(/\+/g, ' '));
  }

  return {
    scheme: m[1]!.toLowerCase(),
    userinfo,
    host: safeDecodeURIComponent(host),
    port,
    path: m[3] ?? '',
    query,
    fragment: safeDecodeURIComponent(m[5] ?? ''),
  };
}
