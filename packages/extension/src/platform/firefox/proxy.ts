import { createRuntime, DEFAULT_BLACKHOLE, type RoutingTable } from '@proxyhelper/core';
import { browser } from 'wxt/browser';
import type { ProxyControl, ProxyDriver } from '../ports.ts';
import { hostOfUrl, toProxyInfo, type ProxyInfo } from './proxy-info.ts';
import { createRequestAuth, type FirefoxAuth } from './request-auth.ts';
import { firefox, type RequestDetails } from './types.ts';

/** Register synchronously, but only authenticate requests routed by this driver (ADR-023). */
export function createFirefoxAuth(): FirefoxAuth {
  const auth = createRequestAuth();
  const filter = { urls: ['<all_urls>'] };
  firefox.webRequest.onBeforeSendHeaders.addListener(auth.headers, filter, [
    'blocking',
    'requestHeaders',
  ]);
  firefox.webRequest.onAuthRequired.addListener(auth.challenge, filter, ['blocking']);
  browser.webRequest.onCompleted.addListener(auth.clear, filter);
  browser.webRequest.onErrorOccurred.addListener(auth.clear, filter);
  return auth;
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

  const errorListeners = new Set<(message: string) => void>();
  const reportError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    errorListeners.forEach((listener) => listener(message));
  };

  const decide = (details: RequestDetails): ProxyInfo[] | undefined => {
    if (!table) return undefined;
    if (incognitoDirect && details.incognito) {
      auth.clear(details);
      return [{ type: 'direct' }];
    }
    let result: string;
    try {
      result = runtime.route(table, details.url, hostOfUrl(details.url));
    } catch (error) {
      // Firefox connects directly when this listener fails. Block the request as Chromium does on PAC errors.
      reportError(error);
      result = DEFAULT_BLACKHOLE;
    }
    const route = toProxyInfo(result, auth.credentialFor);
    auth.track(details.requestId, route);
    return route;
  };
  firefox.proxy.onError.addListener(reportError);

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
    needsSiteAccess: true,
    // eslint-disable-next-line @typescript-eslint/require-await -- Match the asynchronous port contract
    async apply(next: RoutingTable) {
      change(next);
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- Match the asynchronous port contract
    async release() {
      auth.release();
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
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
  };
}
