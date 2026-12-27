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

/**
 * What the panel's conversation holds: the finished turns, which follow-ups
 * carry and which are saved, and the turn that is not finished yet. How a
 * turn gets its answer is `answerTurn`'s business, and what the user may do
 * when, the conversation's (`conversation.ts`).
 */
export interface Transcript {
  /** The finished turns, oldest first. */
  finished: () => readonly Exchange[];
  /** The turn in flight, or the latest one if it failed or stopped empty. Not a finished one. */
  pending: () => { question: string | null } | null;
  /** Takes over a conversation that was saved before. */
  restore: (turns: Exchange[]) => void;
  /** A turn begins after the finished ones. */
  begin: (question: string | null) => void;
  /** The turn is answered: it joins the finished ones, and they are saved. */
  finish: (turn: Exchange) => void;
  /**
   * Takes the latest finished turn out, to be answered again, and saves the
   * others: the saved conversation loses it now, as the panel does.
   */
  takeLast: () => Exchange | null;
  /** Starts over: the saved conversation is cleared now, as the panel shows it. */
  clear: () => void;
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
  let pending: { question: string | null } | null = null;
  /** Counts saves: the background keeps the newest, and only the newest one's result is shown. */
  let revision = 0;

  /**
   * Saves the finished turns as they are now. It goes out at once, carrying
   * its revision: whatever order saves arrive in, the background keeps the
   * newest (PR #4 review). An empty conversation means the user started
   * over, so nothing older can be restored once it is stored.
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
    pending: () => pending,
    restore(turns) {
      history = turns;
      pending = null;
    },
    begin(question) {
      pending = { question };
    },
    finish(turn) {
      history = [...history, turn];
      pending = null;
      persist();
    },
    takeLast() {
      const last = history.at(-1);
      if (last === undefined) return null;
      history = history.slice(0, -1);
      persist();
      return last;
    },
    clear() {
      const cleared = history.length > 0;
      history = [];
      pending = null;
      if (cleared) persist();
    },
  };
}
