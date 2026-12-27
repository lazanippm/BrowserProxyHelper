// HTTP and HTTPS test proxy with Basic authentication, absolute-form requests and CONNECT tunneling.
// Bind each outgoing connection to localAddress so the origin can identify the route.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { listen, splitHostPort } from './util.ts';

interface Login {
  username: string;
  password: string;
}

export interface HttpProxyOptions {
  name: string;
  port: number;
  /** Source address (127.0.0.x) used to identify the route at the origin. */
  localAddress: string;
  /** Accepted logins. A gateway can offer several exits this way. */
  auth?: Login[];
  /**
   * Status to return when credentials are missing. The default is 407. Set 403 to simulate a proxy
   * that skips the challenge. Without a 407, the browser will not send credentials.
   */
  missingAuthStatus?: number;
  /** Supply a certificate to use TLS between the browser and the proxy. */
  tls?: { key: string; cert: string };
  /** Map hostnames to connection addresses. By default all hosts resolve to loopback. */
  resolve?: (host: string) => string;
}

export interface HttpProxyStats {
  requests: number;
  connects: number;
  /** Number of 407 responses. */
  challenges: number;
  /** Refusals per request URL or CONNECT destination, excluding unrelated browser traffic. */
  refusals: Map<string, number>;
  /** Number of requests with an invalid or, on a proxy without authentication, any Proxy-Authorization header. */
  badCredentials: number;
  /** User name of the latest accepted request for each URL and of the latest tunnel to each host:port. */
  users: Map<string, string>;
}

export interface HttpProxy {
  name: string;
  port: number;
  stats: HttpProxyStats;
  close(): Promise<void>;
}

const HOP_BY_HOP = ['proxy-authorization', 'proxy-connection', 'connection', 'keep-alive'];

export async function startHttpProxy(options: HttpProxyOptions): Promise<HttpProxy> {
  const resolveHost = options.resolve ?? (() => '127.0.0.1');
  const stats: HttpProxyStats = {
    requests: 0,
    connects: 0,
    challenges: 0,
    refusals: new Map(),
    badCredentials: 0,
    users: new Map(),
  };
  const users = new Map(
    options.auth?.map(({ username, password }) => [
      `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
      username,
    ]),
  );

  const missingStatus = options.missingAuthStatus ?? 407;
  const statusText = missingStatus === 407 ? 'Proxy Authentication Required' : 'Forbidden';

  /** Return true on successful authentication. Otherwise record the failure and return false. */
  const authorize = (req: http.IncomingMessage): boolean => {
    const given = req.headers['proxy-authorization'];
    const user = users.get(given ?? '');
    if (given !== undefined && user === undefined) stats.badCredentials++;
    if (user !== undefined) stats.users.set(req.url ?? '', user);
    if (!users.size || user !== undefined) return true;
    stats.challenges++;
    const target = req.url ?? '';
    stats.refusals.set(target, (stats.refusals.get(target) ?? 0) + 1);
    return false;
  };

  const server = options.tls
    ? https.createServer({ key: options.tls.key, cert: options.tls.cert })
    : http.createServer();
  const sockets = new Set<net.Socket>();
  server.on('connection', (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  server.on('request', (req: http.IncomingMessage, res: http.ServerResponse) => {
    stats.requests++;
    if (!authorize(req)) {
      res
        .writeHead(missingStatus, {
          'proxy-authenticate': 'Basic realm="ph-test"',
          'content-length': '0',
        })
        .end();
      return;
    }
    let target: URL;
    try {
      target = new URL(req.url ?? '');
    } catch {
      res.writeHead(400).end('expected absolute-form request');
      return;
    }
    const headers: Record<string, string | string[] | undefined> = {
      ...req.headers,
      host: target.host,
    };
    for (const name of HOP_BY_HOP) delete headers[name];
    const upstream = http.request(
      {
        host: resolveHost(target.hostname),
        port: Number(target.port || 80),
        method: req.method,
        path: target.pathname + target.search,
        headers,
        localAddress: options.localAddress,
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });

  server.on('connect', (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    stats.connects++;
    if (!authorize(req)) {
      // A client may reset a refused tunnel before the response finishes.
      client.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') throw error;
      });
      client.end(
        `HTTP/1.1 ${missingStatus} ${statusText}\r\n` +
          'Proxy-Authenticate: Basic realm="ph-test"\r\nContent-Length: 0\r\n\r\n',
      );
      return;
    }

    const { host, port } = splitHostPort(req.url ?? '', 443);
    const upstream = net.connect(
      { host: resolveHost(host), port, localAddress: options.localAddress },
      () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      },
    );
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });

  await listen(server, options.port, '127.0.0.1');
  return {
    name: options.name,
    port: options.port,
    stats,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
