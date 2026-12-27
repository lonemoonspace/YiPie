import { browser } from 'wxt/browser';
import { describeIssues } from '@/contract/issues';
import {
  RPC_CHANNEL,
  RPC_METHODS,
  RpcReply,
  type RpcErrorCode,
  type RpcInput,
  type RpcMethod,
  type RpcOutput,
  type RpcRequest,
} from '@/contract/rpc';

export class RpcError extends Error {
  readonly code: RpcErrorCode;

  constructor(code: RpcErrorCode, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}

export type Transport = (request: RpcRequest) => Promise<unknown>;

const runtimeTransport: Transport = (request) => browser.runtime.sendMessage(request);

/**
 * Calls a background method from an extension page and checks the reply
 * against the contract. (Content scripts will get a zod-free variant in
 * phase 1 — validation there belongs to the server.)
 */
export async function callRpc<M extends RpcMethod>(
  method: M,
  input: RpcInput<M>,
  transport: Transport = runtimeTransport,
): Promise<RpcOutput<M>> {
  const parsed = RpcReply.safeParse(await transport({ channel: RPC_CHANNEL, method, input }));
  // Nobody answered, or something that is not a reply of ours did.
  if (!parsed.success) throw new Error(`The background did not answer ${method}.`);
  const reply = parsed.data;
  if (!reply.ok) throw new RpcError(reply.error.code, reply.error.message);
  const value = RPC_METHODS[method].output.safeParse(reply.value);
  if (!value.success) {
    throw new Error(`Unexpected answer to ${method}: ${describeIssues(value.error).join('; ')}`);
  }
  return value.data as RpcOutput<M>;
}
