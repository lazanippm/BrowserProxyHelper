// The SOCKS5 test proxy (RFC 1928 and RFC 1929) records the authentication methods and address types
// offered by the browser to check whether it supports password authentication and remote DNS resolution.
import net from 'node:net';
import { listen } from './util.ts';

export interface Socks5Options {
  name: string;
  port: number;
  localAddress: string;
  auth?: { username: string; password: string };
  resolve?: (host: string) => string;
}

export interface Socks5Stats {
  connections: number;
  /** Authentication methods offered during each handshake (0 = none, 2 = username and password). */
  offeredMethods: number[][];
  /** Address type for each CONNECT request (1 = IPv4, 3 = domain name, 4 = IPv6). */
  addressTypes: number[];
  authFailures: number;
  /** Number of rejections caused by clients that do not support the required authentication method. */
  rejectedNoMethod: number;
}

export interface Socks5Server {
  name: string;
  port: number;
  stats: Socks5Stats;
  close(): Promise<void>;
}

/** Read buffered bytes. Call `rest()` after the handshake to recover any extra data. */
function byteReader(socket: net.Socket) {
  let buffer = Buffer.alloc(0);
  let closed = false;
  let wake: (() => void) | undefined;
  const onData = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    wake?.();
  };
  socket.on('data', onData);
  socket.on('close', () => {
    closed = true;
    wake?.();
  });
  return {
    async read(n: number): Promise<Buffer> {
      while (buffer.length < n) {
        if (closed) throw new Error('socket closed');
        await new Promise<void>((resolve) => (wake = resolve));
      }
      const out = buffer.subarray(0, n);
      buffer = buffer.subarray(n);
      return out;
    },
    rest(): Buffer {
      socket.off('data', onData);
      return buffer;
    },
  };
}

const REPLY_OK = Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
const replyError = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

export async function startSocks5(options: Socks5Options): Promise<Socks5Server> {
  const resolveHost = options.resolve ?? (() => '127.0.0.1');
  const stats: Socks5Stats = {
    connections: 0,
    offeredMethods: [],
    addressTypes: [],
    authFailures: 0,
    rejectedNoMethod: 0,
  };
  const sockets = new Set<net.Socket>();

  const handle = async (client: net.Socket) => {
    const reader = byteReader(client);
    const [version, methodCount] = await reader.read(2);
    if (version !== 5) return client.destroy();
    const methods = [...(await reader.read(methodCount ?? 0))];
    stats.offeredMethods.push(methods);

    if (options.auth) {
      if (!methods.includes(2)) {
        stats.rejectedNoMethod++;
        return client.end(Buffer.from([5, 0xff]));
      }
      client.write(Buffer.from([5, 2]));
      const [, userLength] = await reader.read(2);
      const username = (await reader.read(userLength ?? 0)).toString();
      const [passLength] = await reader.read(1);
      const password = (await reader.read(passLength ?? 0)).toString();
      const ok = username === options.auth.username && password === options.auth.password;
      if (!ok) {
        stats.authFailures++;
        return client.end(Buffer.from([1, 1]));
      }
      client.write(Buffer.from([1, 0]));
    } else {
      if (!methods.includes(0)) {
        stats.rejectedNoMethod++;
        return client.end(Buffer.from([5, 0xff]));
      }
      client.write(Buffer.from([5, 0]));
    }

    const [, command, , addressType] = await reader.read(4);
    stats.addressTypes.push(addressType ?? 0);
    let host: string;
    if (addressType === 1) host = [...(await reader.read(4))].join('.');
    else if (addressType === 3) {
      const [length] = await reader.read(1);
      host = (await reader.read(length ?? 0)).toString();
    } else if (addressType === 4) {
      const raw = await reader.read(16);
      host = (raw.toString('hex').match(/.{4}/g) ?? []).join(':');
    } else return client.end(replyError(8));
    const port = (await reader.read(2)).readUInt16BE(0);
    if (command !== 1) return client.end(replyError(7));

    const upstream = net.connect(
      { host: resolveHost(host), port, localAddress: options.localAddress },
      () => {
        client.write(REPLY_OK);
        const rest = reader.rest();
        if (rest.length) upstream.write(rest);
        upstream.pipe(client);
        client.pipe(upstream);
      },
    );
    upstream.on('error', () => client.end(replyError(5)));
    client.on('error', () => upstream.destroy());
  };

  const server = net.createServer((client) => {
    stats.connections++;
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    client.on('error', () => undefined);
    handle(client).catch(() => client.destroy());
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
