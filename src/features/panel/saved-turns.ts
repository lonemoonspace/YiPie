import {
  SNAPSHOT_MESSAGE_LENGTH,
  SNAPSHOT_PAGE_BYTES,
  type SnapshotMessage,
} from '@/contract/snapshot';
import type { Exchange } from './state';

/**
 * The conversation as it is saved: never the page, never a credential. A
 * message too long for a snapshot is cut to its start (`savedText`): the
 * background would refuse the whole save otherwise, and every save after it.
 * An answer cut that way, or one that did not end as a whole, is saved as
 * one that stopped.
 */
export function toSnapshotMessages(history: readonly Exchange[]): SnapshotMessage[] {
  return history.flatMap((exchange): SnapshotMessage[] => {
    const answer = savedText(exchange.answer);
    return [
      ...(exchange.question === null
        ? []
        : [{ role: 'user' as const, content: savedText(exchange.question) }]),
      {
        role: 'assistant',
        content: answer,
        stopped: exchange.stopped || exchange.ending !== undefined || answer !== exchange.answer,
        usage: exchange.usage,
      },
    ];
  });
}

/** Saved messages back into turns: each answer with the question just before it, if any. */
export function toExchanges(messages: readonly SnapshotMessage[]): Exchange[] {
  const exchanges: Exchange[] = [];
  let question: string | null = null;
  for (const message of messages) {
    if (message.role === 'user') {
      question = message.content;
      continue;
    }
    const { content: answer, stopped, usage } = message;
    exchanges.push({ question, answer, stopped, usage });
    question = null;
  }
  return exchanges;
}

/** Whether saving `exchange` cuts its question or its answer. */
export function isCutWhenSaved({ question, answer }: Exchange): boolean {
  return savedText(answer) !== answer || (question !== null && savedText(question) !== question);
}

/**
 * Room for one message in a page's snapshot, in bytes: the page's limit less
 * what goes around it (the page key, the other fields).
 */
const MESSAGE_BYTES = SNAPSHOT_PAGE_BYTES - 16 * 1024;

/**
 * The start of `text` that a snapshot can hold: at most
 * `SNAPSHOT_MESSAGE_LENGTH` characters (the schema), and few enough bytes,
 * as stored, that it fits a page's snapshot on its own. Both bounds count:
 * 200,000 Chinese characters are about 600 kB. Cut between characters.
 */
export function savedText(text: string): string {
  const bytes = (part: string) => byteLength(JSON.stringify(part));
  if (text.length <= SNAPSHOT_MESSAGE_LENGTH && bytes(text) <= MESSAGE_BYTES) return text;
  let fits = 0;
  let over = Math.min(text.length, SNAPSHOT_MESSAGE_LENGTH) + 1;
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    if (bytes(text.slice(0, middle)) <= MESSAGE_BYTES) fits = middle;
    else over = middle;
  }
  // Not half a surrogate pair.
  const last = text.charCodeAt(fits - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? fits - 1 : fits);
}

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;
