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
  const answer = await transport({ channel: RPC_CHANNEL, method, input });
  if (answer === undefined) throw new Error(`The background did not answer ${method}.`);
  const reply = RpcReply.safeParse(answer);
  // Not one of our replies, or from a background of another version.
  if (!reply.success) throw unexpected(method, describeIssues(reply.error));
  if (!reply.data.ok) throw new RpcError(reply.data.error.code, reply.data.error.message);
  const value = RPC_METHODS[method].output.safeParse(reply.data.value);
  if (!value.success) throw unexpected(method, describeIssues(value.error));
  return value.data as RpcOutput<M>;
}

function unexpected(method: RpcMethod, issues: string[]): Error {
  return new Error(`Unexpected answer to ${method}: ${issues.join('; ')}`);
}
