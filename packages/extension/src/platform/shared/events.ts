import { browser } from 'wxt/browser';
import type { CommandsPort, MenusPort, RequestEvent, RequestObserver } from '../ports.ts';

/**
 * Observe HTTP, HTTPS, WS and WSS requests in tabs. Skip extension requests and chrome-extension://
 * resources. Register listeners synchronously at creation. Only Firefox reports the proxy of a request.
 */
export function createRequestObserver(reportsProxy = false): RequestObserver {
  const listeners = new Set<(event: RequestEvent) => void>();
  // Chromium does not say which requests come from private windows. Keep closed tabs, whose last requests follow.
  const privateTabs = new Set<number>();
  const track = (tab: { id?: number; incognito: boolean }) => {
    if (tab.incognito && tab.id !== undefined) privateTabs.add(tab.id);
  };
  browser.tabs.onCreated.addListener(track);
  const known = browser.tabs.query({}).then(
    (tabs) => tabs.forEach(track),
    () => undefined,
  );
  const emit = (
    event: RequestEvent,
    {
      ip,
      proxyInfo,
    }: { ip?: string; proxyInfo?: { type: string; host: string; port: number } | null },
  ) => {
    if (ip) event.ip = ip;
    // Firefox describes a direct connection that follows a failed proxy, but not other direct ones.
    if (reportsProxy) event.proxy = proxyInfo && proxyInfo.type !== 'direct' ? proxyInfo : null;
    void known.then(() => {
      if (privateTabs.has(event.tabId)) event.incognito = true;
      listeners.forEach((l) => l(event));
    });
  };
  const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };

  browser.webRequest.onCompleted.addListener((d) => {
    if (d.tabId < 0) return;
    const event: RequestEvent = {
      requestId: d.requestId,
      tabId: d.tabId,
      url: d.url,
      method: d.method,
      type: d.type,
      time: d.timeStamp,
      outcome: 'completed',
      statusCode: d.statusCode,
      fromCache: d.fromCache,
    };
    emit(event, d);
  }, filter);

  browser.webRequest.onErrorOccurred.addListener((d) => {
    if (d.tabId < 0) return;
    const event: RequestEvent = {
      requestId: d.requestId,
      tabId: d.tabId,
      url: d.url,
      method: d.method,
      type: d.type,
      time: d.timeStamp,
      outcome: 'error',
      error: d.error,
      fromCache: d.fromCache,
    };
    emit(event, d);
  }, filter);

  return {
    onRequest(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function createCommands(): CommandsPort {
  return {
    onCommand(listener) {
      const handler = (command: string) => listener(command);
      browser.commands.onCommand.addListener(handler);
      return () => browser.commands.onCommand.removeListener(handler);
    },
  };
}

export function createMenus(): MenusPort {
  return {
    async setItems(items) {
      await browser.contextMenus.removeAll();
      for (const item of items) {
        const [first = 'page', ...rest] = item.contexts;
        browser.contextMenus.create({ id: item.id, title: item.title, contexts: [first, ...rest] });
      }
    },
    onClicked(listener) {
      const handler = (
        info: { menuItemId: string | number },
        tab?: { id?: number; url?: string; incognito?: boolean },
      ) =>
        listener(
          String(info.menuItemId),
          tab?.id !== undefined && tab.url
            ? { id: tab.id, url: tab.url, incognito: !!tab.incognito }
            : null,
        );
      browser.contextMenus.onClicked.addListener(handler);
      return () => browser.contextMenus.onClicked.removeListener(handler);
    },
  };
}
