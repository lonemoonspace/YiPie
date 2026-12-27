import type { SnapshotMessage } from '@/contract/snapshot';
import { messageOf } from './error-message';
import { isCutWhenSaved, toSnapshotMessages } from './saved-turns';
import type { Exchange, PanelEvent } from './state';

export interface TranscriptDeps {
  /**
   * Saves the whole conversation (`snapshot.save`). The background keeps the
   * save with the highest revision this panel sent, whatever order they
   * arrive in.
   */
  save: (
    messages: SnapshotMessage[],
    revision: number,
  ) => Promise<{ truncated: boolean; stored?: boolean }>;
  dispatch: (event: PanelEvent) => void;
}

/** A turn to answer: what it asks, and how many finished turns come before it. */
export interface TurnToRun {
  /** Null for the summary. */
  question: string | null;
  /** The finished turns after these are the ones it takes the place of. */
  keep: number;
}

/**
 * What the panel's conversation holds: the finished turns, which follow-ups
 * carry and which are saved, and the turn that is not finished yet. A turn
 * that takes the place of others (a retry, another model, a new summary)
 * does so once it is answered: until then they are the conversation, here
 * and in the saved copy, so nothing is lost when it fails (#90). How a turn
 * gets its answer is `answerTurn`'s business, and what the user may do when,
 * the conversation's (`conversation.ts`).
 */
export interface Transcript {
  /** The finished turns, oldest first. */
  finished: () => readonly Exchange[];
  /** The turn to run "again": the one that got no answer, or else the latest finished one. */
  latest: () => TurnToRun;
  /** Takes over a conversation that was saved before. */
  restore: (turns: Exchange[]) => void;
  /** A turn begins. */
  begin: (turn: TurnToRun) => void;
  /** The finished turns that the turn begun last takes the place of, while it has no answer. */
  replaced: () => readonly Exchange[];
  /** The turn begun last is answered: it takes its place, and the conversation is saved. */
  finish: (answer: Omit<Exchange, 'question'>) => void;
  /** The turn begun last is given up, as if it had never begun. */
  abandon: () => void;
}

/**
 * `saves` says whether this conversation is saved at all, and `life` changes
 * once the panel goes away: a save answered after that is not shown.
 */
export function createTranscript(
  deps: TranscriptDeps,
  { saves, life }: { saves: () => boolean; life: () => number },
): Transcript {
  let history: Exchange[] = [];
  /** The turn in flight, or the latest one if it failed or stopped empty. Not in `history`. */
  let pending: TurnToRun | null = null;
  /** Counts saves: the background keeps the newest, and only the newest one's result is shown. */
  let revision = 0;

  /**
   * Saves the finished turns as they are now. It goes out at once, carrying
   * its revision: whatever order saves arrive in, the background keeps the
   * newest (PR #4 review).
   */
  function persist() {
    if (!saves()) return;
    const sent = ++revision;
    const sentIn = life();
    const shown = () => sent === revision && sentIn === life();
    const cut = history.some(isCutWhenSaved);
    deps.save(toSnapshotMessages(history), sent).then(
      ({ truncated, stored }) => {
        if (!shown()) return;
        // Not stored (another panel is attached, or a newer save won): it
        // says nothing about this conversation's copy, good or bad (#29).
        if (stored === false) return;
        deps.dispatch(
          truncated || cut
            ? { type: 'snapshot', note: { kind: 'save-truncated' } }
            : { type: 'saved' },
        );
      },
      (error: unknown) => {
        if (!shown()) return;
        deps.dispatch({
          type: 'snapshot',
          note: { kind: 'save-failed', detail: messageOf(error) },
        });
      },
    );
  }

  return {
    finished: () => history,
    latest: () =>
      pending ?? {
        question: history.at(-1)?.question ?? null,
        keep: Math.max(0, history.length - 1),
      },
    restore(turns) {
      history = turns;
      pending = null;
    },
    begin(turn) {
      pending = turn;
    },
    replaced: () => (pending === null ? [] : history.slice(pending.keep)),
    finish(answer) {
      if (pending === null) return;
      const { question, keep } = pending;
      history = [...history.slice(0, keep), { question, ...answer }];
      pending = null;
      persist();
    },
    abandon() {
      pending = null;
    },
  };
}
