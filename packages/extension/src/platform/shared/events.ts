import { browser } from 'wxt/browser';
import type { CommandsPort, MenusPort, RequestEvent, RequestObserver } from '../ports.ts';

/**
 * Observe HTTP, HTTPS, WS and WSS requests in tabs. Skip extension requests and chrome-extension://
 * resources. Register listeners synchronously at creation.
 */
export function createRequestObserver(): RequestObserver {
  const listeners = new Set<(event: RequestEvent) => void>();
  const emit = (event: RequestEvent) => listeners.forEach((l) => l(event));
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
    if (d.ip) event.ip = d.ip;
    emit(event);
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
    if (d.ip) event.ip = d.ip;
    emit(event);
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
