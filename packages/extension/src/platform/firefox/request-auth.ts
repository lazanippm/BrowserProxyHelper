import type { AuthAnswer, AuthPort, Challenger, Credential } from '../ports.ts';
import { withProxyAuthorization, type ProxyInfo } from './proxy-info.ts';
import type { AuthDetails, AuthResponse, HttpHeader, SendHeadersDetails } from './types.ts';

export interface FirefoxAuth extends AuthPort {
  credentialFor(this: void, host: string, port: number): Credential | undefined;
  track(requestId: string, route: ProxyInfo[]): void;
  clear(this: void, details: { requestId: string }): void;
  release(): void;
  headers(this: void, details: SendHeadersDetails): { requestHeaders: HttpHeader[] } | undefined;
  challenge(this: void, details: AuthDetails): Promise<AuthResponse>;
}

// Keep only endpoint identities while a request can fail over. Never retain a URL or password here.
interface RequestRoute {
  endpoints: Set<string>;
  attempted?: string;
}

const address = (host: string, port: number) => `${host.toLowerCase()}:${port}`;

/** A matching saved login alone does not authorize handling the browser's own proxy. */
export function createRequestAuth(): FirefoxAuth {
  const requests = new Map<string, RequestRoute>();
  let resolver: ((challenger: Challenger) => Promise<AuthAnswer>) | undefined;
  let credentials: ReadonlyMap<string, Credential> = new Map();
  const credentialFor = (host: string, port: number) => credentials.get(address(host, port));
  const rejectedListeners = new Set<(challenger: Challenger) => void>();

  return {
    preemptive: true,
    credentialFor,
    setCredentials(next) {
      credentials = next;
    },
    setResolver(next) {
      resolver = next;
    },
    onRejected(listener) {
      rejectedListeners.add(listener);
      return () => rejectedListeners.delete(listener);
    },
    track(requestId, route) {
      // A redirect may reuse a request ID with a different route.
      requests.delete(requestId);
      const endpoints = new Set<string>();
      for (const { type, host, port } of route) {
        if ((type === 'http' || type === 'https') && host && port) {
          endpoints.add(`${type}://${address(host, port)}`);
        }
      }
      if (requestId && endpoints.size) requests.set(requestId, { endpoints });
    },
    clear({ requestId }) {
      requests.delete(requestId);
    },
    release() {
      requests.clear();
      credentials = new Map();
    },
    headers({ requestId, requestHeaders, proxyInfo }) {
      const route = requests.get(requestId);
      if (!route) return;
      // A different HTTP proxy may be controlled by the browser or another extension.
      if (proxyInfo?.type === 'http' || proxyInfo?.type === 'https') {
        const key = address(proxyInfo.host, proxyInfo.port);
        if (!route.endpoints.has(`${proxyInfo.type}://${key}`)) return;
      }
      // A direct or SOCKS fallback can still carry our previous header.
      const next = withProxyAuthorization(requestHeaders ?? [], proxyInfo, credentialFor);
      return next && { requestHeaders: next };
    },
    async challenge({ requestId, isProxy, challenger }) {
      if (!isProxy || !challenger) return {};
      const route = requests.get(requestId);
      if (!route) return {};
      const key = address(challenger.host, challenger.port);
      if (!route.endpoints.has(`http://${key}`) && !route.endpoints.has(`https://${key}`))
        return {};
      if (route.attempted === key) {
        rejectedListeners.forEach((listener) => listener(challenger));
        return { cancel: true };
      }
      try {
        const answer = (await resolver?.(challenger)) ?? 'pass';
        // The driver can be released while the background checks the login.
        if (answer === 'pass' || requests.get(requestId) !== route) return {};
        if (answer === 'cancel') return { cancel: true };
        route.attempted = key;
        return { authCredentials: answer };
      } catch {
        return requests.get(requestId) === route ? { cancel: true } : {};
      }
    },
  };
}
