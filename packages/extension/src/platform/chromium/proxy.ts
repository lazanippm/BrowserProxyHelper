import type { RoutingTable } from '@proxyhelper/core';
import { browser, type Browser } from 'wxt/browser';
import type { AuthAnswer, AuthPort, Challenger, ProxyDriver } from '../ports.ts';

/** Apply the PAC on Chromium (ADR-004). The mandatory flag prevents direct connections on PAC errors. */
export function createChromiumProxyDriver(): ProxyDriver {
  return {
    platform: 'chromium',
    needsSiteAccess: false,
    async apply(_table: RoutingTable, pac: string) {
      await browser.proxy.settings.set({
        value: { mode: 'pac_script', pacScript: { data: pac, mandatory: true } },
        scope: 'regular',
      });
    },
    async release() {
      await browser.proxy.settings.clear({ scope: 'regular' });
    },
    async getControl() {
      const setting = await browser.proxy.settings.get({});
      return setting.levelOfControl;
    },
    onControlChanged(listener) {
      const handler = () => listener();
      browser.proxy.settings.onChange.addListener(handler);
      return () => browser.proxy.settings.onChange.removeListener(handler);
    },
    async setIncognito(mode) {
      if (!(await browser.extension.isAllowedIncognitoAccess())) return false;
      if (mode === 'same') await browser.proxy.settings.clear({ scope: 'incognito_persistent' });
      else {
        await browser.proxy.settings.set({
          value: { mode: 'direct' },
          scope: 'incognito_persistent',
        });
      }
      return true;
    },
    onError(listener) {
      // Chromium also reports every failed connection to a proxy here. The request log explains those.
      const handler = (details: { error: string; details?: string }) => {
        if (!details.error.includes('PAC_')) return;
        listener(details.details ? `${details.error}: ${details.details}` : details.error);
      };
      browser.proxy.onProxyError.addListener(handler);
      return () => browser.proxy.onProxyError.removeListener(handler);
    },
  };
}

/**
 * Register onAuthRequired synchronously at creation for MV3. Use asyncBlocking to await credentials.
 * Cancel repeated challenges for the same request to prevent retries with rejected credentials (S5).
 * Challenges also arrive while the browser uses another proxy. A cancelled one would lock users out of it.
 */
export function createChromiumAuth(): AuthPort {
  let resolver: ((challenger: Challenger) => Promise<AuthAnswer>) | undefined;
  const pending = new Set<string>();
  const rejectedListeners = new Set<(challenger: Challenger) => void>();
  const clear = (details: { requestId: string }) => pending.delete(details.requestId);

  browser.webRequest.onAuthRequired.addListener(
    (details, asyncCallback) => {
      const reply = (response: Browser.webRequest.BlockingResponse) => asyncCallback?.(response);
      if (!details.isProxy || !details.challenger) {
        reply({});
        return undefined;
      }
      const challenger = { host: details.challenger.host, port: details.challenger.port };
      if (pending.has(details.requestId)) {
        rejectedListeners.forEach((l) => l(challenger));
        reply({ cancel: true });
        return undefined;
      }
      void (resolver ? resolver(challenger) : Promise.resolve<AuthAnswer>('pass'))
        .then((answer) => {
          if (answer === 'pass') return reply({});
          if (answer === 'cancel') return reply({ cancel: true });
          pending.add(details.requestId);
          reply({ authCredentials: answer });
        })
        .catch(() => reply({ cancel: true }));
      return undefined;
    },
    { urls: ['<all_urls>'] },
    ['asyncBlocking'],
  );
  browser.webRequest.onCompleted.addListener(clear, { urls: ['<all_urls>'] });
  browser.webRequest.onErrorOccurred.addListener(clear, { urls: ['<all_urls>'] });

  return {
    preemptive: false,
    // Chromium asks for credentials through the resolver.
    setCredentials: () => undefined,
    setResolver(next) {
      resolver = next;
    },
    onRejected(listener) {
      rejectedListeners.add(listener);
      return () => rejectedListeners.delete(listener);
    },
  };
}
