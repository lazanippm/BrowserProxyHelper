/**
 * Infer the likely cause from the browser error, the original route and the proxy authentication history.
 * This pure function returns a key and parameters for the UI to translate (hint.* in ui/i18n.ts).
 *
 * Observations from Edge tests (docs/COMPAT.md §7)
 * - CONNECT errors other than 407 (502, 503, 403, 400…) produce ERR_TUNNEL_CONNECTION_FAILED.
 * - An unreachable proxy, including the REJECT sink, produces ERR_PROXY_CONNECTION_FAILED.
 * - A proxy that accepts then closes the connection (SOCKS port, TLS port or unreachable target) can produce ERR_EMPTY_RESPONSE.
 * - Chrome and Edge send credentials only after a 407. Extensions cannot send them earlier.
 *   Firefox sends credentials up front (ADR-023), so a 403 often means bad credentials or an IP restriction.
 * - Cancelling authentication for missing or invalid credentials also produces ERR_TUNNEL_CONNECTION_FAILED.
 *   Check recent authentication failures first.
 */
import { DEFAULT_BLACKHOLE } from '@proxyhelper/core';
import type { FailureHint } from '../messaging/contract.ts';

/** Authentication history for one proxy (host:port). See proxy-auth.ts. */
export interface ProxyAuthRecord {
  /** Number of 407 challenges received. */
  challenges: number;
  /** Number of 407 challenges without configured credentials. */
  missing: number;
  /** Number of repeated challenges on the same request after submitting credentials. */
  rejected: number;
  /** Timestamps of the latest challenge, missing credentials and rejection. */
  lastChallengeAt?: number;
  lastMissingAt?: number;
  lastRejectedAt?: number;
  /** HTTP status of the latest authentication warm-up request. */
  warmUpStatus?: number;
  /** Fingerprint of the login that the browser received last and that the proxy has not refused. */
  login?: string;
  updatedAt: number;
}

export interface FailureContext {
  /** Browser error code, e.g. `net::ERR_TUNNEL_CONNECTION_FAILED`. */
  error: string;
  /** Time of failure. */
  time: number;
  /** Route in use when the request was made. */
  route: { rule: string | null; via: string[]; pac: string };
  /** Whether the proxy has configured credentials, indexed by normalized host:port. */
  hasCredentials(proxy: string): boolean;
  auth(proxy: string): ProxyAuthRecord | undefined;
  /** Firefox sends credentials up front without waiting for a 407 (ADR-023). */
  preemptiveAuth?: boolean;
}

/** Normalize host:port by lowercasing the host and stripping IPv6 brackets. */
export function proxyKey(host: string, port: number | string): string {
  return `${host.toLowerCase().replace(/^\[|\]$/g, '')}:${Number(port)}`;
}

/** Return the first proxy, e.g. `HTTPS a:443; DIRECT` becomes { scheme: 'HTTPS', key: 'a:443' }. Return null for DIRECT. */
export function firstProxy(pac: string): { scheme: string; key: string } | null {
  const first = pac.split(';')[0]?.trim() ?? '';
  const match = /^([A-Z0-9]+)\s+(\[[^\]]+\]|[^\s:]+):(\d+)$/i.exec(first);
  if (!match) return null;
  return { scheme: match[1]!.toUpperCase(), key: proxyKey(match[2]!, match[3]!) };
}

const BLACKHOLE = firstProxy(DEFAULT_BLACKHOLE)!.key;
const OUTBOUND_NAMES = new Set(['DIRECT', 'COMPATIBLE', 'REJECT', 'REJECT-DROP', 'PASS']);

const TUNNEL_REFUSED = new Set([
  'ERR_TUNNEL_CONNECTION_FAILED',
  // Firefox
  'NS_ERROR_PROXY_BAD_GATEWAY',
  'NS_ERROR_PROXY_FORBIDDEN',
  'NS_ERROR_PROXY_SERVICE_UNAVAILABLE',
  'NS_ERROR_PROXY_GATEWAY_TIMEOUT',
  'NS_ERROR_PROXY_TOO_MANY_REQUESTS',
]);
const UNREACHABLE = new Set([
  'ERR_PROXY_CONNECTION_FAILED',
  'NS_ERROR_PROXY_CONNECTION_REFUSED',
  'NS_ERROR_UNKNOWN_PROXY_HOST',
]);
const CLOSED = new Set(['ERR_EMPTY_RESPONSE', 'ERR_CONNECTION_CLOSED', 'ERR_CONNECTION_RESET']);
const TIMEOUT = new Set(['ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT', 'NS_ERROR_NET_TIMEOUT']);
const AUTH_FAILED = new Set([
  'ERR_HTTP_RESPONSE_CODE_FAILURE',
  'ERR_PROXY_AUTH_UNSUPPORTED',
  'NS_ERROR_PROXY_AUTHENTICATION_FAILED',
]);

/** Maximum time difference between a failure and a related authentication event. */
const AUTH_WINDOW = 60_000;

/** Infer the cause, returning null for direct requests and errors unrelated to the proxy. */
export function diagnoseFailure(context: FailureContext): FailureHint | null {
  const code = context.error.replace(/^net::/, '');
  const proxy = firstProxy(context.route.pac);
  if (!proxy) return null;

  if (proxy.key === BLACKHOLE) {
    return UNREACHABLE.has(code)
      ? { key: 'blocked', params: { rule: context.route.rule ?? '' } }
      : null;
  }

  const last = context.route.via[context.route.via.length - 1];
  const node = last && !OUTBOUND_NAMES.has(last) ? last : proxy.key;
  const params: Record<string, string> = { node, proxy: proxy.key };
  const auth = context.auth(proxy.key);
  if (auth?.warmUpStatus) params.status = String(auth.warmUpStatus);

  if (TUNNEL_REFUSED.has(code) || AUTH_FAILED.has(code)) {
    // Check only events within one minute of the failure. The same code has other causes.
    const recent = (at: number | undefined) =>
      at !== undefined && Math.abs(at - context.time) <= AUTH_WINDOW;
    if (recent(auth?.lastRejectedAt)) return { key: 'auth-rejected', params };
    if (recent(auth?.lastMissingAt)) return { key: 'auth-missing', params };
  }
  if (TUNNEL_REFUSED.has(code)) {
    if (context.hasCredentials(proxy.key) && !auth?.challenges) {
      // Firefox already sent credentials. A 403 suggests a bad password or an IP restriction.
      if (context.preemptiveAuth) {
        return code === 'NS_ERROR_PROXY_FORBIDDEN'
          ? { key: 'auth-refused', params }
          : { key: 'tunnel-refused', params };
      }
      // Without a 407 challenge, Chromium never sends the configured credentials.
      return { key: 'auth-no-challenge', params };
    }
    return { key: 'tunnel-refused', params };
  }
  if (AUTH_FAILED.has(code)) return null;
  if (code === 'ERR_PROXY_CERTIFICATE_INVALID') return { key: 'proxy-certificate', params };
  if (code.startsWith('ERR_SOCKS_')) return { key: 'socks-failed', params };
  if (UNREACHABLE.has(code)) return { key: 'proxy-unreachable', params };
  if (CLOSED.has(code)) {
    return { key: proxy.scheme.startsWith('SOCKS') ? 'socks-failed' : 'proxy-closed', params };
  }
  if (TIMEOUT.has(code)) return { key: 'proxy-timeout', params };
  return null;
}
