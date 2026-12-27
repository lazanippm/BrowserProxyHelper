/**
 * Minimal Firefox API types missing from WXT's Chrome-based `browser` declarations.
 * See MDN for proxy.onRequest, proxy.onError and webRequest.onAuthRequired (which can return a Promise).
 */
import { browser } from 'wxt/browser';
import type { ProxyInfo } from './proxy-info.ts';

export interface RequestDetails {
  requestId: string;
  url: string;
  /** Whether the request originated in a private window. */
  incognito?: boolean;
  tabId: number;
  type: string;
}

export interface AuthDetails {
  requestId: string;
  isProxy: boolean;
  challenger?: { host: string; port: number };
}

export interface HttpHeader {
  name: string;
  value?: string;
  binaryValue?: number[];
}

export interface SendHeadersDetails {
  requestId: string;
  requestHeaders?: HttpHeader[];
  /** The proxy this connection uses. Absent on direct connections. */
  proxyInfo?: { type: string; host: string; port: number } | null;
}

export type AuthResponse = {
  cancel?: boolean;
  authCredentials?: { username: string; password: string };
};

interface Event<L> {
  addListener(listener: L, ...extra: unknown[]): void;
  removeListener(listener: L): void;
}

export interface FirefoxApi {
  proxy: {
    onRequest: Event<
      (details: RequestDetails) => ProxyInfo[] | undefined | Promise<ProxyInfo[] | undefined>
    >;
    onError: Event<(error: Error) => void>;
  };
  webRequest: {
    onBeforeSendHeaders: Event<
      (details: SendHeadersDetails) => { requestHeaders?: HttpHeader[] } | undefined
    >;
    onAuthRequired: Event<(details: AuthDetails) => AuthResponse | Promise<AuthResponse>>;
  };
}

export const firefox = browser as unknown as FirefoxApi;
