// The test origin receives requests for all test domains through --host-resolver-rules.
// Each proxy forwards from a different 127.0.0.x address so the origin can identify the route.
import http from 'node:http';
import https from 'node:https';
import { listen, normalizeAddress } from './util.ts';

export interface OriginRequest {
  time: number;
  method: string;
  url: string;
  host: string;
  route: string;
  headers: http.IncomingHttpHeaders;
}

export interface Page {
  status?: number;
  headers?: Record<string, string>;
  body: string | Uint8Array;
  contentType?: string;
}

export interface OriginServer {
  port: number;
  log: OriginRequest[];
  /** Register pages by path. Unregistered paths return plain text. */
  pages: Map<string, Page>;
  /** Paths that fail over a direct connection, as on a network that blocks them. */
  blocked: Set<string>;
  close(): Promise<void>;
}

export async function startOrigin(
  port: number,
  routeOf: (remoteAddress: string) => string,
  tls?: { key: string; cert: string },
): Promise<OriginServer> {
  const log: OriginRequest[] = [];
  const pages = new Map<string, Page>();
  const blocked = new Set<string>();

  const answer: http.RequestListener = (req, res) => {
    const route = routeOf(normalizeAddress(req.socket.remoteAddress));
    const scheme = tls ? 'https' : 'http';
    const url = new URL(req.url ?? '/', `${scheme}://${req.headers.host ?? 'origin'}`);
    log.push({
      time: Date.now(),
      method: req.method ?? 'GET',
      url: url.href,
      host: url.host,
      route,
      headers: req.headers,
    });
    if (route === 'direct' && blocked.has(url.pathname)) {
      req.socket.destroy();
      return;
    }
    res.setHeader('x-ph-route', route);
    res.setHeader('cache-control', 'no-store');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-expose-headers', 'x-ph-route');

    if (url.pathname === '/generate_204') {
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/echo') {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ route, method: req.method, url: url.href, headers: req.headers }));
      return;
    }
    const page = pages.get(url.pathname);
    if (page) {
      res
        .writeHead(page.status ?? 200, {
          'content-type': page.contentType ?? 'text/html; charset=utf-8',
          ...page.headers,
        })
        .end(page.body);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(`ok ${route}`);
  };
  const server = tls ? https.createServer(tls, answer) : http.createServer(answer);

  await listen(server, port, '127.0.0.1');
  return {
    port,
    log,
    pages,
    blocked,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
