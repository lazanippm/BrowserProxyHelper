import { onBroadcast, runtimeTransport } from '../platform/shared/runtime-transport.ts';
import { createRpcClient } from './client.ts';
import { isBackgroundEvent, type BackgroundEvent } from './contract.ts';

/** RPC entry point for extension pages. */
export const rpc = createRpcClient(runtimeTransport);

/** Subscribe to background events. */
export function onBackgroundEvent(listener: (event: BackgroundEvent) => void): () => void {
  return onBroadcast((message) => {
    if (isBackgroundEvent(message)) listener(message);
  });
}

export { requestSiteAccess } from '../platform/shared/site-access.ts';
export { RpcError } from './client.ts';
export type * from './contract.ts';
