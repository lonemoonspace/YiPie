import type { AnswerLanguage, TrimmingStrategy } from '@/contract/general-settings';
import type { PageContext } from '@/contract/page-context';
import type { PromptConfig } from '@/contract/prompt-config';
import type { ModelChoice, PanelModelConfig } from '@/contract/rpc';
import type { TurnUsage } from '@/contract/snapshot';
import { resolveAnswerLanguage, type ResolvedLanguage } from '@/domain/answer-language';
import {
  DEFAULT_CONTEXT_WINDOW,
  estimateMessages,
  planContent,
  type ContentPlan,
  type CutStrategy,
} from '@/domain/budget';
import type { ChatMessage } from '@/domain/llm/request';
import { turnUsage } from '@/domain/llm/usage';
import {
  conversationMessages,
  pageContent,
  promptValues,
  type HistoryMessage,
} from '@/domain/prompt/messages';
import { countVariable } from '@/domain/prompt/render';
import { estimateTokens } from '@/domain/token-estimate';
import type { ChatOutcome } from '@/platform/llm/client';
import { messageOf } from './error-message';
import type {
  BudgetWindow,
  CutNote,
  Exchange,
  PanelEvent,
  PanelProblem,
  PromptChoice,
  Turn,
} from './state';

/** What a turn reads before it starts: always fresh, so the panel follows the settings. */
export interface RunSetup {
  /** The model menu, without credentials. */
  choices: ModelChoice[];
  /** The model in use, with its key; null when there is none. */
  config: PanelModelConfig | null;
  /** The default prompt; null when there is none. */
  prompt: Pick<PromptConfig, 'system' | 'user'> | null;
  /** The prompt menu: names only. */
  prompts: PromptChoice[];
  /** The default prompt's id; null when there is none. */
  promptId: string | null;
  trimming: TrimmingStrategy;
  answerLanguage: AnswerLanguage;
  /** Opening the panel on the page summarizes it right away; off, it waits for `summarize`. */
  autoSummarize: boolean;
}

export interface StreamRequest {
  config: PanelModelConfig;
  messages: ChatMessage[];
  signal: AbortSignal;
  onText: (text: string) => void;
  onReasoning: (text: string) => void;
  onRetry: (retry: { seconds: number }) => void;
  onStreamOptionsRejected: () => void;
}

export interface AnswerDeps {
  setup: () => Promise<RunSetup>;
  /** The page as it is now (`page.getContext`). */
  extract: () => Promise<PageContext>;
  /** Streams one answer; never throws (`streamChat`). */
  stream: (request: StreamRequest) => Promise<ChatOutcome>;
  /** The service of a model refused `stream_options` (`models.disableStreamUsage`). */
  disableStreamUsage: (id: string) => Promise<unknown>;
  dispatch: (event: PanelEvent) => void;
  /** The name of the language to answer in, for `{{language}}`. */
  language: (language: ResolvedLanguage) => string;
  /** Runs `flush` before the next paint and returns a way to cancel that. */
  frame: (flush: () => void) => () => void;
}

/** A turn to answer, and what the conversation wants to know of it meanwhile. */
export interface TurnToAnswer {
  /** Null for the summary. */
  question: string | null;
  /** The finished turns before it. */
  past: readonly Exchange[];
  /** The panel works on the selection, not on the page. */
  onSelection: boolean;
  /** Cuts, this once, a page that the settings send as it is. */
  cut: boolean;
  signal: AbortSignal;
  /** False once something newer took over: nothing more of this turn is shown. */
  current: () => boolean;
  /** The settings it goes by were read. */
  onSetup: (setup: RunSetup) => void;
  /** The request goes out: from here on, aborting ends it and keeps what arrived. */
  onRequest: () => void;
}

/** How answering a turn ended. `source` is the text its quotes are checked against. */
export type TurnResult =
  /** Something newer took over, and this turn shows nothing more. */
  | { kind: 'overtaken' }
  | { kind: 'failed'; problem: PanelProblem }
  | ({ kind: 'done'; answer: string; usage: TurnUsage; source: string } & Pick<Turn, 'ending'>)
  /** Stopped by the user; without an answer, nothing had arrived. */
  | { kind: 'stopped'; answer: string; usage: TurnUsage | null; source: string };

/** How a page sent as it is gets cut when the service refused it as too long. */
export const CUT_RETRY_STRATEGY: CutStrategy = 'back';

/**
 * Answers one turn (docs/development-plan.md §4.4, details 1 and 4): reads
 * the settings and the page as they are now, builds the request from them
 * and the turns before it, fits the page into the model's context window,
 * and streams the answer into the panel. What becomes of the conversation is
 * up to the caller.
 */
export async function answerTurn(deps: AnswerDeps, turn: TurnToAnswer): Promise<TurnResult> {
  const { question, onSelection, current } = turn;
  const overtaken = { kind: 'overtaken' } as const;
  const failed = (problem: PanelProblem) => ({ kind: 'failed', problem }) as const;

  let setup: RunSetup;
  try {
    setup = await deps.setup();
  } catch (error) {
    return failed({ kind: 'config', detail: messageOf(error) });
  }
  if (!current()) return overtaken;
  turn.onSetup(setup);
  const { config, prompt } = setup;
  if (config === null) return failed({ kind: 'no-model' });
  if (prompt === null) return failed({ kind: 'no-prompt' });

  let page: PageContext;
  try {
    page = await deps.extract();
  } catch (error) {
    return failed({ kind: 'extract', detail: messageOf(error) });
  }
  if (!current()) return overtaken;
  // What the turn is about. Extraction may have cut it at its own limit: the
  // model is told (`pageContent`), and so is the user (`cutNote`).
  const subject = onSelection
    ? { text: page.selection, truncated: page.selectionTruncated }
    : { text: page.text, truncated: page.truncated };
  if (subject.text.trim() === '') {
    return failed({ kind: onSelection ? 'empty-selection' : 'empty-page' });
  }

  const strategy = turn.cut && setup.trimming === 'nothing' ? CUT_RETRY_STRATEGY : setup.trimming;
  const past = toHistoryMessages(turn.past);
  const language = deps.language(resolveAnswerLanguage(setup.answerLanguage, page.lang));
  const build = (content: string) =>
    conversationMessages(prompt, promptValues(page, content, language), past, question);
  const plan = planContent({
    content: pageContent(subject),
    strategy,
    contextWindow: config.contextWindow,
    measure: (content) => estimateMessages(build(content)),
    occurrences: countVariable(prompt.system, 'content') + countVariable(prompt.user, 'content'),
  });
  if (plan.kind === 'too-long') {
    const { requiredTokens, contextWindow, assumedWindow } = plan;
    return failed({ kind: 'too-long', requiredTokens, contextWindow, assumedWindow });
  }
  const window: BudgetWindow | null =
    plan.kind === 'unchecked'
      ? null
      : {
          contextWindow: config.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
          assumedWindow: config.contextWindow === null,
        };

  const messages = build(plan.content);
  deps.dispatch({
    type: 'requesting',
    origin: new URL(config.baseURL).origin,
    cut: cutNote(plan, subject.truncated),
  });

  // One render per frame, however fast the tokens come.
  let answer = '';
  let reasoning = '';
  let unsent = '';
  let unsentReasoning = '';
  let scheduled = false;
  let cancel = () => {};
  const flush = () => {
    scheduled = false;
    if (unsentReasoning !== '' && current()) {
      deps.dispatch({ type: 'reasoning', text: unsentReasoning });
    }
    if (unsent !== '' && current()) deps.dispatch({ type: 'text', text: unsent });
    unsent = '';
    unsentReasoning = '';
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    cancel = deps.frame(flush);
  };
  turn.onRequest();
  const outcome = await deps.stream({
    config,
    messages,
    signal: turn.signal,
    onText: (text) => {
      answer += text;
      unsent += text;
      schedule();
    },
    onReasoning: (text) => {
      reasoning += text;
      unsentReasoning += text;
      schedule();
    },
    onRetry: ({ seconds }) => {
      if (current()) deps.dispatch({ type: 'retrying', seconds });
    },
    // Remembered for the next request, whoever makes it (§4.5, decision 2).
    // Should this fail, the next request is refused once more and the
    // client asks again without the field.
    onStreamOptionsRejected: () => {
      deps.disableStreamUsage(config.id).catch(() => undefined);
    },
  });
  if (scheduled) cancel();
  flush();
  if (!current()) return overtaken;

  // Reasoning is output the service bills for, though it is not the answer.
  const estimate = {
    input: estimateMessages(messages),
    output: estimateTokens(reasoning + answer),
  };
  // The quotes are checked against the text the model was given: the
  // selection, or the page.
  const source = onSelection ? `${page.selection}\n${page.text}` : page.text;
  switch (outcome.kind) {
    case 'done': {
      if (answer === '') return failed({ kind: 'empty-answer' });
      const { ending } = outcome;
      const usage = turnUsage(outcome.usage, estimate);
      return { kind: 'done', answer, usage, source, ...(ending === undefined ? {} : { ending }) };
    }
    case 'stopped':
      // A stopped stream reports no usage: the estimate is all there is.
      return {
        kind: 'stopped',
        answer,
        usage: answer === '' ? null : turnUsage(null, estimate),
        source,
      };
    case 'error':
      return failed({ kind: 'llm', error: outcome.error, window });
  }
}

function cutNote(plan: ContentPlan, extractionCut: boolean): CutNote | null {
  if (plan.kind === 'trimmed') {
    const { strategy, keptTokens, totalTokens, contextWindow, assumedWindow } = plan;
    return { kind: 'budget', strategy, keptTokens, totalTokens, contextWindow, assumedWindow };
  }
  return extractionCut ? { kind: 'extraction' } : null;
}

/** The conversation as a request carries it: answers and the questions between them. */
function toHistoryMessages(history: readonly Exchange[]): HistoryMessage[] {
  return history.flatMap((exchange) => [
    ...(exchange.question === null ? [] : [{ role: 'user' as const, content: exchange.question }]),
    { role: 'assistant' as const, content: exchange.answer },
  ]);
}
