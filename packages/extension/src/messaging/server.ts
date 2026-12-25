import type { MessageTransport } from '../platform/ports.ts';
import {
  isRpcRequest,
  type RpcMethod,
  type RpcParams,
  type RpcResponse,
  type RpcResult,
} from './contract.ts';

export type RpcHandlers = {
  [M in RpcMethod]: (params: RpcParams<M>) => RpcResult<M> | Promise<RpcResult<M>>;
};

/** Register handlers and return an unsubscribe function. Missing handlers return unknown-method. */
export function serveRpc(transport: MessageTransport, handlers: Partial<RpcHandlers>): () => void {
  return transport.onRequest((message) => {
    if (!isRpcRequest(message)) return undefined;
    const handler = handlers[message.method] as ((params: unknown) => unknown) | undefined;
    if (!handler) {
      return Promise.resolve<RpcResponse>({
        ok: false,
        error: { code: 'unknown-method', message: message.method },
      });
    }
    return Promise.resolve()
      .then(() => handler(message.params))
      .then(
        (result): RpcResponse => ({ ok: true, result: result as RpcResult<RpcMethod> }),
        (error: unknown): RpcResponse => ({
          ok: false,
          error: {
            code: 'internal',
            message: error instanceof Error ? error.message : String(error),
          },
        }),
      );
  });
}
