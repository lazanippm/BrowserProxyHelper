import type { FetchOptions, HttpPort } from '../ports.ts';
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
  const request = <T extends { length: number }>(
    url: string,
    options: FetchOptions,
    read: (response: Response) => Promise<T>,
  ) =>
    withUserAgent(url, options.userAgent, options.headers ?? {}, async (headers) => {
      const response = await fetch(url, {
        cache: 'no-store',
        headers,
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      const content = await read(response);
      if (options.maxSize && content.length > options.maxSize) {
        throw new Error(msg('http.tooLarge', { size: content.length, max: options.maxSize }));
      }
      return { response, content };
    });
  return {
    async fetchText(url, options) {
      const { response, content } = await request(url, options, (r) => r.text());
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => (headers[key] = value));
      return { status: response.status, text: content, headers };
    },
    async fetchBytes(url, options) {
      const { response, content } = await request(
        url,
        options,
        async (r) => new Uint8Array(await r.arrayBuffer()),
      );
      return { status: response.status, bytes: content };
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
        // Browsers hide the status of redirects they do not follow.
        const status = response.type === 'opaqueredirect' ? 302 : response.status;
        return { ok: true, status, ms };
      } catch (error) {
        return {
          ok: false,
          ms: performance.now() - started,
          timedOut: error instanceof DOMException && error.name === 'TimeoutError',
        };
      }
    },
  };
}

/** Firefox supports setting the header directly. */
export const headerUserAgent: UserAgentStrategy = (_url, userAgent, headers, task) =>
  task(userAgent ? { ...headers, 'User-Agent': userAgent } : headers);
