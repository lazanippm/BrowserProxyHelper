// The local network includes an origin and several proxies. TEST_BROWSER_ARGS maps all domains to loopback
// so no traffic leaves the machine. The origin identifies each route by source address (see ROUTE_ADDRESS).
import { ensureTestCertificate } from './certs.ts';
import { startHttpProxy, type HttpProxy } from './http-proxy.ts';
import { startOrigin, type OriginServer } from './origin.ts';
import { startSocks5, type Socks5Server } from './socks5.ts';

/** Source address for each route. */
export const ROUTE_ADDRESS = {
  direct: '127.0.0.1',
  'http-a': '127.0.0.2',
  'http-auth': '127.0.0.3',
  'https-auth': '127.0.0.4',
  socks: '127.0.0.5',
  'socks-auth': '127.0.0.6',
  'http-wrong': '127.0.0.7',
  'http-strict': '127.0.0.8',
} as const;

export type RouteName = keyof typeof ROUTE_ADDRESS;

export const PORTS = {
  origin: 18080,
  httpA: 18081,
  httpAuth: 18082,
  httpWrong: 18084,
  /** A proxy that returns 403 instead of 407 when credentials are missing. */
  httpStrict: 18085,
  httpsAuth: 18443,
  socks: 11080,
  socksAuth: 11081,
  /** No listener on this port, simulating an unreachable proxy. */
  dead: 18089,
} as const;

export const CREDENTIALS = { username: 'ph', password: 'secret' } as const;

/** Resolve all domains to loopback and trust the test proxy’s self-signed certificate. */
export const TEST_BROWSER_ARGS = [
  '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost',
  '--ignore-certificate-errors',
];

export interface TestNetwork {
  origin: OriginServer;
  httpA: HttpProxy;
  httpAuth: HttpProxy;
  httpWrong: HttpProxy;
  httpStrict: HttpProxy;
  httpsAuth: HttpProxy;
  socks: Socks5Server;
  socksAuth: Socks5Server;
  close(): Promise<void>;
}

export function routeNameOf(address: string): RouteName | 'unknown' {
  const entry = Object.entries(ROUTE_ADDRESS).find(([, value]) => value === address);
  return (entry?.[0] as RouteName | undefined) ?? 'unknown';
}

export async function startTestNetwork(options: { certDir: string }): Promise<TestNetwork> {
  const tls = ensureTestCertificate(options.certDir);
  const origin = await startOrigin(PORTS.origin, routeNameOf);
  const httpA = await startHttpProxy({
    name: 'http-a',
    port: PORTS.httpA,
    localAddress: ROUTE_ADDRESS['http-a'],
  });
  const httpAuth = await startHttpProxy({
    name: 'http-auth',
    port: PORTS.httpAuth,
    localAddress: ROUTE_ADDRESS['http-auth'],
    auth: CREDENTIALS,
  });
  const httpWrong = await startHttpProxy({
    name: 'http-wrong',
    port: PORTS.httpWrong,
    localAddress: ROUTE_ADDRESS['http-wrong'],
    auth: CREDENTIALS,
  });
  const httpStrict = await startHttpProxy({
    name: 'http-strict',
    port: PORTS.httpStrict,
    localAddress: ROUTE_ADDRESS['http-strict'],
    auth: CREDENTIALS,
    missingAuthStatus: 403,
  });
  const httpsAuth = await startHttpProxy({
    name: 'https-auth',
    port: PORTS.httpsAuth,
    localAddress: ROUTE_ADDRESS['https-auth'],
    auth: CREDENTIALS,
    tls,
  });
  const socks = await startSocks5({
    name: 'socks',
    port: PORTS.socks,
    localAddress: ROUTE_ADDRESS.socks,
  });
  const socksAuth = await startSocks5({
    name: 'socks-auth',
    port: PORTS.socksAuth,
    localAddress: ROUTE_ADDRESS['socks-auth'],
    auth: CREDENTIALS,
  });
  const all = [origin, httpA, httpAuth, httpWrong, httpStrict, httpsAuth, socks, socksAuth];
  return {
    origin,
    httpA,
    httpAuth,
    httpWrong,
    httpStrict,
    httpsAuth,
    socks,
    socksAuth,
    close: async () => {
      await Promise.all(all.map((s) => s.close()));
    },
  };
}
