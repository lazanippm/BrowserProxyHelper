import { describe, expect, it } from 'vitest';
import type { MessageTransport } from '../platform/ports.ts';
import { createRpcClient, RpcError } from './client.ts';
import { serveRpc } from './server.ts';

/** Test the UI and background contract with an in-memory transport and no browser. */
function memoryTransport(): MessageTransport {
  const handlers: Array<(message: unknown) => Promise<unknown> | undefined> = [];
  return {
    async request(message) {
      for (const handler of handlers) {
        const pending = handler(structuredClone(message));
        if (pending) return structuredClone(await pending);
      }
      return undefined;
    },
    onRequest(handler) {
      handlers.push(handler);
      return () => handlers.splice(handlers.indexOf(handler), 1);
    },
  };
}

describe('messaging', () => {
  it('returns the result of the background handler to the client', async () => {
    const transport = memoryTransport();
    serveRpc(transport, { ping: () => ({ version: '1.2.3', startedAt: 42 }) });
    const rpc = createRpcClient(transport);
    await expect(rpc('ping')).resolves.toEqual({ version: '1.2.3', startedAt: 42 });
  });

  it('passes handler errors back as RpcError', async () => {
    const transport = memoryTransport();
    serveRpc(transport, {
      ping: () => {
        throw new Error('boom');
      },
    });
    const rpc = createRpcClient(transport);
    await expect(rpc('ping')).rejects.toMatchObject({ code: 'internal', message: 'boom' });
  });

  it('reports no-response when the background does not reply', async () => {
    const rpc = createRpcClient(memoryTransport());
    const error = await rpc('ping').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect((error as RpcError).code).toBe('no-response');
  });
});
