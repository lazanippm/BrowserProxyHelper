import type { FetchTextResult, HttpPort } from '../ports.ts';
import { msg } from '../../i18n/messages.ts';

/**
 * Chromium drops User-Agent headers set via fetch, so rewrite them with DNR (ADR-017).
 * Firefox allows setting the request header directly.
 */
export type UserAgentStrategy = <T>(
  url: string,
  userAgent: string | undefined,
  headers: Record<string, string>,
  task: (headers: Record<string, string>) => Promise<T>,
) => Promise<T>;

/**
 * Subscription, rule set, latency and exit lookup requests use the active proxy settings.
 *
 * Avoid `credentials: 'omit'`. It prevents Chromium from authenticating with the proxy,
 * causing requests through authenticated proxies to fail (M3 end-to-end tests).
 */
export function createHttp(withUserAgent: UserAgentStrategy): HttpPort {
  return {
    fetchText(url, options) {
      return withUserAgent(
        url,
        options.userAgent,
        options.headers ?? {},
        async (headers): Promise<FetchTextResult> => {
          const response = await fetch(url, {
            cache: 'no-store',
            headers,
            signal: AbortSignal.timeout(options.timeoutMs),
          });
          const text = await response.text();
          if (options.maxChars && text.length > options.maxChars) {
            throw new Error(msg('http.tooLarge', { size: text.length, max: options.maxChars }));
          }
          const responseHeaders: Record<string, string> = {};
          response.headers.forEach((value, key) => (responseHeaders[key] = value));
          return { status: response.status, text, headers: responseHeaders };
        },
      );
    },
    async probe(url, timeoutMs) {
      const started = performance.now();
      try {
        const response = await fetch(url, {
          cache: 'no-store',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const ms = performance.now() - started;
        await response.body?.cancel().catch(() => undefined);
        return { ok: true, status: response.status, ms };
      } catch (error) {
        return {
          ok: false,
          ms: performance.now() - started,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}

/** Firefox supports setting the header directly. */
export const headerUserAgent: UserAgentStrategy = (_url, userAgent, headers, task) =>
  task(userAgent ? { ...headers, 'User-Agent': userAgent } : headers);
