import type { Server } from 'node:net';

export function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

/** Convert an IPv4-mapped address such as `::ffff:127.0.0.2` to `127.0.0.2`. */
export function normalizeAddress(address: string | undefined): string {
  if (!address) return '';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

/** Split `host:port` or `[v6]:port` into its components. */
export function splitHostPort(value: string, defaultPort: number): { host: string; port: number } {
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(value);
  if (v6) return { host: v6[1] ?? '', port: Number(v6[2] ?? defaultPort) };
  const index = value.lastIndexOf(':');
  if (index < 0) return { host: value, port: defaultPort };
  return { host: value.slice(0, index), port: Number(value.slice(index + 1)) };
}
