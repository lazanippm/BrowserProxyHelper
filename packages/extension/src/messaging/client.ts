import { msg } from '../i18n/messages.ts';
import type { MessageTransport } from '../platform/ports.ts';
import type { RpcMethod, RpcParams, RpcRequest, RpcResponse, RpcResult } from './contract.ts';

export class RpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

type ParamsArg<M extends RpcMethod> = RpcParams<M> extends void ? [] : [params: RpcParams<M>];

export type RpcCall = <M extends RpcMethod>(
  method: M,
  ...args: ParamsArg<M>
) => Promise<RpcResult<M>>;

/** Create a type-safe RPC client. */
export function createRpcClient(transport: MessageTransport): RpcCall {
  return async <M extends RpcMethod>(method: M, ...args: ParamsArg<M>) => {
    const request: RpcRequest<M> = { kind: 'ph-rpc', method, params: args[0] };
    const response = (await transport.request(request)) as RpcResponse<M> | undefined;
    if (!response) throw new RpcError('no-response', msg('rpc.noResponse', { method }));
    if (!response.ok) throw new RpcError(response.error.code, response.error.message);
    return response.result;
  };
}
