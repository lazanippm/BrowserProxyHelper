// The local network includes an origin and several proxies. TEST_BROWSER_ARGS maps all domains to loopback
// so no traffic leaves the machine. The origin identifies each route by source address (see ROUTE_ADDRESS).
import { readFileSync } from 'node:fs';
import { ensureTestCertificate } from './certs.ts';
import { startHttpProxy, type HttpProxy } from './http-proxy.ts';
import { startOrigin, type OriginServer } from './origin.ts';
import { startSocks5, type Socks5Server } from './socks5.ts';
import { startStun, type StunServer } from './stun.ts';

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

/** A binary rule set that Mihomo made. It contains +.shop.test. */
export const BINARY_RULE_SET = readFileSync(
  new URL('../../../packages/core/test/fixtures/domains.mrs', import.meta.url),
);

/** Give each parallel Playwright worker its own ports. Worker 0 and the spikes use the base ports. */
const shift = Number(process.env.TEST_PARALLEL_INDEX ?? 0) * 100;

export const PORTS = {
  origin: 18080 + shift,
  /** The same origin with TLS. Browsers reach it through a tunnel and use the tunnel again. */
  originTls: 18444 + shift,
  httpA: 18081 + shift,
  httpAuth: 18082 + shift,
  httpWrong: 18084 + shift,
  /** A proxy that returns 403 instead of 407 when credentials are missing. */
  httpStrict: 18085 + shift,
  httpsAuth: 18443 + shift,
  socks: 11080 + shift,
  socksAuth: 11081 + shift,
  /** UDP. Pages reach it only when WebRTC goes around the proxy. */
  stun: 13478 + shift,
  /** No listener on this port, simulating an unreachable proxy. */
  dead: 18089 + shift,
};

export const CREDENTIALS = { username: 'ph', password: 'secret' } as const;
/** A second login that the http-auth proxy accepts as well. */
export const OTHER_LOGIN = { username: 'ph-other', password: 'secret2' } as const;

/** Resolve all domains to loopback and trust the test proxy’s self-signed certificate. */
export const TEST_BROWSER_ARGS = [
  '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost',
  '--ignore-certificate-errors',
];

export interface TestNetwork {
  origin: OriginServer;
  originTls: OriginServer;
  httpA: HttpProxy;
  httpAuth: HttpProxy;
  httpWrong: HttpProxy;
  httpStrict: HttpProxy;
  httpsAuth: HttpProxy;
  socks: Socks5Server;
  socksAuth: Socks5Server;
  stun: StunServer;
  close(): Promise<void>;
}

export function routeNameOf(address: string): RouteName | 'unknown' {
  const entry = Object.entries(ROUTE_ADDRESS).find(([, value]) => value === address);
  return (entry?.[0] as RouteName | undefined) ?? 'unknown';
}

export async function startTestNetwork(options: { certDir: string }): Promise<TestNetwork> {
  const tls = ensureTestCertificate(options.certDir);
  const origin = await startOrigin(PORTS.origin, routeNameOf);
  const originTls = await startOrigin(PORTS.originTls, routeNameOf, tls);
  const httpA = await startHttpProxy({
    name: 'http-a',
    port: PORTS.httpA,
    localAddress: ROUTE_ADDRESS['http-a'],
  });
  const httpAuth = await startHttpProxy({
    name: 'http-auth',
    port: PORTS.httpAuth,
    localAddress: ROUTE_ADDRESS['http-auth'],
    auth: [CREDENTIALS, OTHER_LOGIN],
  });
  const httpWrong = await startHttpProxy({
    name: 'http-wrong',
    port: PORTS.httpWrong,
    localAddress: ROUTE_ADDRESS['http-wrong'],
    auth: [CREDENTIALS],
  });
  const httpStrict = await startHttpProxy({
    name: 'http-strict',
    port: PORTS.httpStrict,
    localAddress: ROUTE_ADDRESS['http-strict'],
    auth: [CREDENTIALS],
    missingAuthStatus: 403,
  });
  const httpsAuth = await startHttpProxy({
    name: 'https-auth',
    port: PORTS.httpsAuth,
    localAddress: ROUTE_ADDRESS['https-auth'],
    auth: [CREDENTIALS],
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
  const stun = await startStun(PORTS.stun);
  const proxies = [httpA, httpAuth, httpWrong, httpStrict, httpsAuth, socks, socksAuth];
  const all = [origin, originTls, ...proxies, stun];
  return {
    origin,
    originTls,
    httpA,
    httpAuth,
    httpWrong,
    httpStrict,
    httpsAuth,
    socks,
    socksAuth,
    stun,
    close: async () => {
      await Promise.all(all.map((s) => s.close()));
    },
  };
}
