import { createRuntime, type RoutingTable } from '@proxyhelper/core';
import { browser } from 'wxt/browser';
import type { AuthPort, Credential, ProxyControl, ProxyDriver } from '../ports.ts';
import { hostOfUrl, proxyEndpoints, toProxyInfo, type ProxyInfo } from './proxy-info.ts';
import { firefox, type AuthResponse } from './types.ts';

type Resolver = (challenger: {
  host: string;
  port: number;
  prefetch?: boolean;
}) => Promise<Credential | undefined>;

/**
 * onRequest adds credentials to ProxyInfo at connection time (ADR-023). SOCKS5 uses a username and password,
 * HTTP and HTTPS use Proxy-Authorization. Cache credentials for synchronous lookups by the routing driver.
 * Handle any subsequent 407 via onAuthRequired (blocking with a returned Promise on Firefox).
 */
export interface FirefoxAuth extends AuthPort {
  /** Last resolved credentials by host:port for synchronous reads in onRequest. */
  cached(host: string, port: number): Credential | undefined;
  /** Prefetch credentials for a batch of proxies after each routing update. */
  prefetch(endpoints: Array<{ host: string; port: number }>): Promise<void>;
}

export function createFirefoxAuth(): FirefoxAuth {
  let resolver: Resolver | undefined;
  const cache = new Map<string, Credential>();
  const pending = new Set<string>();
  const rejectedListeners = new Set<(challenger: { host: string; port: number }) => void>();
  const clear = (details: { requestId: string }) => pending.delete(details.requestId);

  firefox.webRequest.onAuthRequired.addListener(
    (details): AuthResponse | Promise<AuthResponse> => {
      if (!details.isProxy || !details.challenger) return {};
      const challenger = { host: details.challenger.host, port: details.challenger.port };
      // Cancel a repeated challenge on the same request to avoid retrying rejected credentials.
      if (pending.has(details.requestId)) {
        rejectedListeners.forEach((l) => l(challenger));
        return { cancel: true };
      }
      return (resolver ? resolver(challenger) : Promise.resolve(undefined))
        .then((credential): AuthResponse => {
          if (!credential) return { cancel: true };
          pending.add(details.requestId);
          return { authCredentials: credential };
        })
        .catch(() => ({ cancel: true }));
    },
    { urls: ['<all_urls>'] },
    ['blocking'],
  );
  browser.webRequest.onCompleted.addListener(clear, { urls: ['<all_urls>'] });
  browser.webRequest.onErrorOccurred.addListener(clear, { urls: ['<all_urls>'] });

  return {
    preemptive: true,
    setResolver(next) {
      resolver = next;
    },
    onRejected(listener) {
      rejectedListeners.add(listener);
      return () => rejectedListeners.delete(listener);
    },
    cached(host, port) {
      return cache.get(`${host}:${port}`);
    },
    async prefetch(endpoints) {
      cache.clear();
      if (!resolver) return;
      for (const { host, port } of endpoints) {
        const credential = await resolver({ host, port, prefetch: true }).catch(() => undefined);
        if (credential) cache.set(`${host}:${port}`, credential);
      }
    },
  };
}

/**
 * Firefox uses proxy.onRequest for each request (ADR-004) and shares the Chromium PAC runtime.
 * - Requests arriving before the first routing update wait for it to prevent unintended direct connections.
 * - When disabled, return undefined to restore browser proxy settings.
 * - Check the request's incognito flag when private windows are set to connect directly.
 */
export function createFirefoxProxyDriver(auth: FirefoxAuth): ProxyDriver {
  const runtime = createRuntime();
  let table: RoutingTable | null | undefined;
  let incognitoDirect = false;
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const listeners = new Set<() => void>();

  const decide = (details: { url: string; incognito?: boolean }): ProxyInfo[] | undefined => {
    if (!table) return undefined;
    if (incognitoDirect && details.incognito) return [{ type: 'direct' }];
    const result = runtime.route(table, details.url, hostOfUrl(details.url));
    return toProxyInfo(result, (host, port) => auth.cached(host, port));
  };

  firefox.proxy.onRequest.addListener(
    (details) => {
      if (table === undefined) return ready.then(() => decide(details));
      return decide(details);
    },
    { urls: ['<all_urls>'] },
  );

  const control = (): ProxyControl =>
    table ? 'controlled_by_this_extension' : 'controllable_by_this_extension';
  /** Notify only on actual changes in control to avoid a rebuild after each update. */
  const change = (next: RoutingTable | null) => {
    const before = control();
    table = next;
    markReady();
    if (control() !== before) listeners.forEach((l) => l());
  };

  return {
    platform: 'firefox',
    async apply(next: RoutingTable) {
      await auth.prefetch(proxyEndpoints(next));
      change(next);
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- Match the asynchronous port contract
    async release() {
      change(null);
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- Match the asynchronous port contract
    async getControl() {
      return control();
    },
    onControlChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async setIncognito(mode) {
      incognitoDirect = mode === 'direct';
      return browser.extension.isAllowedIncognitoAccess();
    },
    onError(listener) {
      const handler = (error: Error) => listener(error.message);
      firefox.proxy.onError.addListener(handler);
      return () => firefox.proxy.onError.removeListener(handler);
    },
  };
}
