import { browser } from 'wxt/browser';
import type { MessageTransport } from '../ports.ts';

/** Message transport using runtime.sendMessage and runtime.onMessage on Chromium and Firefox. */
export const runtimeTransport: MessageTransport = {
  request(message) {
    return browser.runtime.sendMessage(message);
  },
  onRequest(handler) {
    const listener = (
      message: unknown,
      _sender: unknown,
      sendResponse: (response?: unknown) => void,
    ): boolean => {
      const pending = handler(message);
      if (!pending) return false;
      pending.then(sendResponse, (error: unknown) =>
        sendResponse({ ok: false, error: { code: 'transport', message: String(error) } }),
      );
      // Return true for asynchronous sendResponse on browsers that cannot handle a returned Promise.
      return true;
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  },
};

/** Broadcast to extension pages and ignore errors when no page is listening. */
export function broadcast(event: unknown): void {
  browser.runtime.sendMessage(event).catch(() => undefined);
}

/** Receive background broadcasts in an extension page. */
export function onBroadcast(listener: (event: unknown) => void): () => void {
  const handler = (message: unknown): undefined => {
    listener(message);
    return undefined;
  };
  browser.runtime.onMessage.addListener(handler);
  return () => browser.runtime.onMessage.removeListener(handler);
}
