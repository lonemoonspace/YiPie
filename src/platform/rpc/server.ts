import { browser } from 'wxt/browser';
import * as z from 'zod/mini';
import { describeIssues } from '@/contract/issues';
import {
  RPC_METHODS,
  RpcRequest,
  type CallerKind,
  type MethodDefinition,
  type RpcMethod,
  type RpcOutput,
  type RpcParsedInput,
  type RpcReply,
} from '@/contract/rpc';
import { createLogger } from '@/platform/logger';
import { NotFoundError } from '@/platform/settings/errors';
import { ReadOnlyRecordError } from '@/platform/storage';
import { classifyCaller, type SenderLike } from './caller-policy';
import { RpcRefusal } from './errors';
import { failure, isRpcMessage } from './messaging';

const logger = createLogger('rpc');

export interface HandlerContext {
  caller: CallerKind;
  /** The sender's tab, for the panel and the content script (both live in one). */
  tabId: number | undefined;
  documentId: string | undefined;
  /**
   * The sender's URL as the browser reports it: the URL its document loaded
   * with, which a single-page app's `pushState` does not change. Never write
   * it to a log (it can carry tokens), nor `tabUrl`.
   */
  url: string | undefined;
  /**
   * The URL of the sender's tab as the browser reports it now, that is, of
   * its top frame, following `pushState` and hash changes. For our content
   * script, which runs only in the top frame, the page it is on.
   */
  tabUrl: string | undefined;
}

export type RpcHandlers = {
  [M in RpcMethod]: (input: RpcParsedInput<M>, context: HandlerContext) => Promise<RpcOutput<M>>;
};

type AnyHandler = (input: unknown, context: HandlerContext) => Promise<unknown>;

export interface DispatcherOptions {
  /**
   * Resolves once `storage.local` is closed to content scripts. No handler
   * runs before that, and every call is refused while it rejects.
   */
  storageIsolated: () => Promise<void>;
  /** Whether `documentId` is the panel attached in `tabId` (platform/inject/registry). */
  panelAttached: (tabId: number, documentId: string) => Promise<boolean>;
}

/**
 * Turns one incoming message into a reply. Every check lives here, so no
 * handler can skip one: the method must exist, the caller must be allowed to
 * call it (a panel must also be the one attached in its tab), the input must
 * match the contract, storage must be isolated, and the handler's output must
 * match the contract too.
 */
export function createDispatcher(
  handlers: RpcHandlers,
  extensionId: string,
  { storageIsolated, panelAttached }: DispatcherOptions,
) {
  /** Fails closed: no tab, no document id or an unreadable registry all mean "not attached". */
  const isAttachedPanel = async (sender: SenderLike): Promise<boolean> => {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.documentId === undefined) return false;
    try {
      return await panelAttached(tabId, sender.documentId);
    } catch (error) {
      logger.error('Could not read the panel registry:', error);
      return false;
    }
  };

  return async (message: unknown, sender: SenderLike): Promise<RpcReply> => {
    const request = RpcRequest.safeParse(message);
    if (!request.success) return failure('bad-request', 'Malformed RPC request.');

    const { method } = request.data;
    if (!Object.hasOwn(RPC_METHODS, method)) {
      return failure('unknown-method', `Unknown method: ${method}`);
    }
    const definition: MethodDefinition = RPC_METHODS[method as RpcMethod];

    const caller = classifyCaller(sender, extensionId);
    if (caller === null || !definition.callers.includes(caller)) {
      logger.warn('Refused', method, 'from', caller ?? 'an unrecognized sender', originOf(sender));
      return failure('forbidden', `${caller ?? 'This sender'} may not call ${method}.`);
    }

    // Any page that learns the panel's URL can load it, so a panel document
    // is trusted only once it has attached with its tab's nonce.
    if (
      caller === 'panel' &&
      definition.beforeAttach !== true &&
      !(await isAttachedPanel(sender))
    ) {
      logger.warn('Refused', method, 'from a panel that is not attached in its tab');
      return failure('forbidden', `Only the panel attached in this tab may call ${method}.`);
    }

    const input = definition.input.safeParse(request.data.input);
    if (!input.success) return failure('bad-request', messageOf(input.error));

    // Fail closed: a request that arrives during start-up waits here, and none
    // is served if the browser will not restrict storage.local.
    try {
      await storageIsolated();
    } catch (error) {
      logger.error('Refused', method, 'because storage.local is not isolated:', error);
      return failure(
        'storage-not-isolated',
        `storage.local could not be closed to content scripts, so requests are refused: ${messageOf(error)}`,
      );
    }

    try {
      const handler = handlers[method as RpcMethod] as AnyHandler;
      const value = await handler(input.data, {
        caller,
        tabId: sender.tab?.id,
        documentId: sender.documentId,
        url: sender.url,
        tabUrl: sender.tab?.url,
      });
      return { ok: true, value: definition.output.parse(value) };
    } catch (error) {
      if (error instanceof RpcRefusal) return failure(error.code, error.message);
      if (error instanceof ReadOnlyRecordError) return failure('read-only', error.message);
      if (error instanceof NotFoundError) return failure('not-found', error.message);
      logger.error(method, 'failed:', messageOf(error), error);
      return failure('internal', messageOf(error));
    }
  };
}

/** Must run synchronously at service-worker start, so no message is missed. */
export function registerRpcServer(handlers: RpcHandlers, options: DispatcherOptions): void {
  const dispatch = createDispatcher(handlers, browser.runtime.id, options);

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isRpcMessage(message)) return false;
    void dispatch(message, sender).then(sendResponse);
    // Keeps the channel open for the asynchronous reply.
    return true;
  });
}

/**
 * Where a message came from, for logs: scheme and host only. A page's URL can
 * carry tokens in its query or fragment.
 */
function originOf(sender: SenderLike): string {
  if (sender.url === undefined) return '(no URL)';
  try {
    const url = new URL(sender.url);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '(unparseable URL)';
  }
}

/** What the caller, and in the end the user, reads. A schema's own error message is a page of JSON. */
function messageOf(error: unknown): string {
  if (error instanceof z.core.$ZodError) return describeIssues(error).join('; ');
  return error instanceof Error ? error.message : String(error);
}
