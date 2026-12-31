import type { PageContext } from '@/contract/page-context';
import type { SnapshotView } from '@/contract/rpc';
import type { PanelMode } from '@/contract/rpc-wire';
import { checkCitations, quotesOf } from '@/domain/citation';
import { answerTurn, type AnswerDeps, type RunSetup } from './answer-turn';
import { messageOf } from './error-message';
import { createLatestOnly } from './latest-only';
import { createModelSwitcher, type ModelPick } from './model-switcher';
import { toExchanges } from './saved-turns';
import type { Exchange } from './state';
import { createTranscript, type TranscriptDeps, type TurnToRun } from './transcript';

export interface ConversationDeps extends AnswerDeps, TranscriptDeps {
  /** The conversation saved for this page in this tab (`snapshot.get`). */
  restore: () => Promise<SnapshotView>;
  /** Makes a model the default (`models.choose`). */
  choose: (pick: ModelPick) => Promise<unknown>;
  /** Makes a prompt the default (`prompts.choose`). */
  choosePrompt: (id: string) => Promise<unknown>;
}

export interface Conversation {
  /**
   * Once attached: restores this page's conversation, or summarizes the
   * page; with `autoSummarize` off, it waits for `summarize` instead. A
   * panel opened on the selection always summarizes that, and keeps
   * its conversation to itself: nothing is restored or saved, so the page's
   * own conversation stays as it was (docs/development-plan.md §4.6).
   */
  open: (mode?: PanelMode) => Promise<void>;
  /**
   * Starts over with a new summary of the page. As with every run that takes
   * the place of finished turns, they go once the new answer is complete: if
   * it fails or is stopped, they are still there (#90).
   */
  summarize: () => void;
  /**
   * Asks a follow-up question about the page. False when it cannot be asked
   * now (blank, nothing answered yet, or a request in flight): nothing
   * happens, and the question stays where the user typed it (#56).
   */
  ask: (question: string) => boolean;
  /**
   * Runs the latest turn again. With `cut`, a page sent as it is (`nothing`)
   * is cut this once; the setting stays as it is.
   */
  retry: (options?: { cut?: boolean }) => void;
  /**
   * Ends the request in flight; what arrived stays, unless it was to take
   * the place of an answer that is complete: then that one stays.
   */
  stop: () => void;
  /** Makes the pick the default model, then runs the latest turn again with it. */
  switchModel: (pick: ModelPick) => void;
  /** Makes `id` the default prompt, then starts over with a new summary that uses it. */
  switchPrompt: (id: string) => void;
  /**
   * What the menus show changed in storage (a default, the prompt list, the
   * interface language), from this panel or from anywhere else. With nothing
   * on its way the menus show it now; a request or a pick keeps them saying
   * what it uses, and they catch up once it ends. Never starts a request (#73).
   */
  menusChanged: () => void;
  /**
   * The model configurations changed. A run that stopped because there was
   * no model runs again; otherwise the menus show the change, as with
   * `menusChanged` (§4.8, #73).
   */
  modelsChanged: () => void;
  /**
   * The panel is going away: the request in flight ends, and nothing still
   * on its way is shown or acted on (a save's result, a model pick, a
   * restore). A save already sent is still stored: it is the conversation.
   */
  dispose: () => void;
}

/** When a pick from a menu was made: its action, and the panel's `generation`. */
interface PickMade {
  at: number;
  life: number;
}

/** The summary: no question, and nothing before it. */
const SUMMARY: TurnToRun = { question: null, keep: 0 };

/**
 * The panel's conversation with the model about one page
 * (docs/development-plan.md §4.4): what the user may do when, and what each
 * action leads to. The turns themselves, and saving them, are in
 * `transcript.ts`; answering one is in `answer-turn.ts`. There is never more
 * than one request in flight: a new one ends the old one, and nothing the
 * old one reports is shown (§4.4, decision 6).
 *
 * Every step that waits (a restore, a model pick) belongs to the action that
 * started it, and goes no further once the user has done something else or
 * the panel has gone away.
 */
export function createConversation(deps: ConversationDeps): Conversation {
  let run: AbortController | null = null;
  /** Counts actions (open, a request, a pick from a menu, dispose): a waiting step checks it is still the latest. */
  let action = 0;
  /** The action of the newest pick from either menu; 0 once a pick failed. */
  let picked = 0;
  /**
   * The action of the first pick in the latest run of picks: picks made one
   * after another, with nothing else in between, go on together, and a
   * failure of any of them stops the others. A pick made before something
   * else (a stop, a request) is not part of it any more (#57).
   */
  let pickedSince = 0;
  /**
   * The user asked for a summary that waits for the picks on their way: a
   * pick made after that starts a new run of picks, though `action` stayed
   * as it was so that the summary can follow them (PR #83 review).
   */
  let picksAsked = false;
  /** Bumped by `dispose`: a save answered after it is not shown. */
  let generation = 0;
  /** What the panel works on; a selection conversation is never saved. */
  let mode: PanelMode = 'page';
  /** Opened without a summary, as the settings ask: a model pick only changes the default. */
  let waiting = false;
  /** The run whose request is out: from then on the stream ends it, and keeps what arrived. */
  let requested: AbortController | null = null;
  /** Makes the pick that could not be stored again; what retry does while its failure shows. */
  let failedPick: (() => void) | null = null;
  /** The latest run found no model: one set up now lets it run (`modelsChanged`). */
  let noModel = false;
  /**
   * The menus may not show what is stored: it changed while something on
   * its way kept them as they were, or a read of it has not been shown yet
   * (#73). Cleared only once a read is shown.
   */
  let menusBehind = false;
  /** Counts reads of the menus: only the newest one is shown (PR #106 review). */
  let menusRead = 0;
  /** Set by `dispose`, cleared by `open`: the menus are not read in between. */
  let gone = false;
  const transcript = createTranscript(deps, {
    // A selection's conversation stays with its panel (§4.6).
    saves: () => mode === 'page',
    life: () => generation,
  });

  /** Fills both menus from what the settings say now. */
  const menus = (setup: RunSetup) => {
    deps.dispatch({ type: 'models', models: setup.choices, modelId: setup.config?.id ?? null });
    deps.dispatch({ type: 'prompts', prompts: setup.prompts, promptId: setup.promptId });
  };

  const drop = () => {
    run?.abort();
    run = null;
  };

  /**
   * Checks the quotes of turn `index` against the page text and shows what
   * came of it (docs/development-plan.md §4.6). Nothing for an answer that
   * quotes nothing.
   */
  function verify(index: number, answer: string, text: string) {
    const check = checkCitations(answer, text);
    if (check !== null) deps.dispatch({ type: 'citations', index, answer, check });
  }

  /**
   * A restored conversation came without the page: when its answers quote
   * the page, the page is read once more to check them. A failure to read it
   * leaves them unchecked; the reducer drops a check whose turn has changed
   * by the time it arrives.
   */
  async function verifyRestored(exchanges: readonly Exchange[]) {
    if (!exchanges.some(({ answer }) => quotesOf(answer).length > 0)) return;
    const life = generation;
    let page: PageContext;
    try {
      page = await deps.extract();
    } catch {
      return;
    }
    if (life !== generation) return;
    exchanges.forEach(({ answer }, index) => verify(index, answer, page.text));
  }

  /** Runs a turn; once it ends, the menus catch up with what changed meanwhile (#73). */
  function start(turn: TurnToRun, options: { cut?: boolean } = {}): Promise<void> {
    return runTurn(turn, options).finally(catchUp);
  }

  async function runTurn(turn: TurnToRun, options: { cut?: boolean }) {
    const { question, keep } = turn;
    action += 1;
    waiting = false;
    failedPick = null;
    noModel = false;
    drop();
    const controller = new AbortController();
    run = controller;
    transcript.begin(turn);
    deps.dispatch({ type: 'start', question, keep });

    const result = await answerTurn(deps, {
      question,
      past: transcript.finished().slice(0, keep),
      onSelection: mode === 'selection',
      cut: options.cut === true,
      signal: controller.signal,
      current: () => run === controller,
      onSetup: menus,
      onRequest: () => {
        requested = controller;
      },
    });
    if (result.kind === 'overtaken' || run !== controller) return;
    run = null;
    if (result.kind === 'failed') {
      const { problem } = result;
      noModel = problem.kind === 'no-model';
      bringBack();
      deps.dispatch({ type: 'failed', problem });
      return;
    }
    const { answer, usage, source } = result;
    // Cut at the length limit, or cut off, it still replaces what was there:
    // some services never say that an answer is complete.
    const ending = result.kind === 'done' ? result.ending : undefined;
    const how = ending === undefined ? {} : { ending };
    if (result.kind === 'done') {
      deps.dispatch({ type: 'finished', usage: result.usage, ...how });
    } else {
      // Stopped by the user, it replaces only answers they had stopped too,
      // not one that ran to its end; with nothing in it, none at all.
      if (usage === null || transcript.replaced().some(({ stopped }) => !stopped)) return giveUp();
      deps.dispatch({ type: 'stopped', usage });
    }
    verify(keep, answer, source);
    transcript.finish({ answer, stopped: result.kind === 'stopped', usage, ...how });
  }

  /** The turn in flight ends without an answer: what it was to replace is shown again (#90). */
  function bringBack() {
    if (transcript.replaced().length > 0) deps.dispatch({ type: 'putBack' });
  }

  /**
   * The user stopped the turn in flight, and it keeps nothing. If it was to
   * replace others, the conversation is what it was before; otherwise the
   * turn stays, empty, and can run again.
   */
  function giveUp() {
    if (transcript.replaced().length > 0) {
      bringBack();
      transcript.abandon();
    }
    deps.dispatch({ type: 'stopped', usage: null });
  }

  function retry(options: { cut?: boolean } = {}) {
    // The pick failed, not a turn: trying again makes the pick again. Waiting
    // for the user, nothing more runs after it (#27).
    if (failedPick !== null) {
      const again = failedPick;
      failedPick = null;
      again();
      return;
    }
    void start(transcript.latest(), options);
  }

  function restart() {
    void start(SUMMARY);
  }

  // A model pick and a prompt pick go out on their own queues. What follows
  // them waits until neither is still on its way, so the run reads both new
  // defaults: a new summary if the prompt changed, otherwise the latest turn
  // again with the new model. Only the newest pick of each menu reports
  // (createLatestOnly), and nothing follows once the user has done something
  // else or the panel has gone away.
  //
  // A stop does not take a pick back: it ends the conversation's request,
  // while the pick changes the default the user chose in the menu. A pick
  // already sent cannot be called back anyway, so taking back only the ones
  // still queued behind it would store an older pick than the menu shows.
  // Closing the panel (`dispose`) does not either: the next panel opens with
  // the default stored, which should be the pick the menu showed last, not
  // an older one that was on its way. Only nothing is shown any more.
  let modelPicking = false;
  let promptPicking = false;
  let promptPicked = false;
  const follow = () => {
    if (modelPicking || promptPicking) return;
    const fresh = promptPicked;
    promptPicked = false;
    if (picked !== action || waiting) return;
    if (fresh) restart();
    else retry();
  };
  /**
   * The menus show a pick at once; when it was not stored, they go back to
   * the defaults as stored, so they say what the next request uses and
   * picking the same entry again is a change (#27).
   */
  const showStored = () => {
    menusBehind = true;
    const at = action;
    const read = ++menusRead;
    deps.setup().then(
      (setup) => {
        // A newer read is on its way, or the panel went away.
        if (read !== menusRead || gone) return;
        // Something started meanwhile: it shows the menus itself, or they
        // are read again once it ends (PR #106 review).
        if (at !== action) {
          catchUp();
          return;
        }
        menusBehind = false;
        menus(setup);
      },
      // Read again the next time nothing is on its way.
      () => undefined,
    );
  };
  /**
   * Once nothing is on its way, the menus show the stored defaults again: a
   * request keeps them saying what it uses, and a pick shows itself until it
   * is stored (#73).
   */
  const catchUp = () => {
    if (gone || !menusBehind || run !== null || modelPicking || promptPicking) return;
    showStored();
  };
  const menusChanged = () => {
    menusBehind = true;
    catchUp();
  };
  const pickFailed = (error: unknown, again: () => void, made: PickMade) => {
    // The user did something else after this pick (stopped, asked, picked
    // again after a stop): its failure is not about what they are doing now,
    // and takes over neither a newer pick nor Retry (#57).
    if (picked !== action || made.at < pickedSince) {
      // A newer pick from the other menu may have been waiting for this one.
      follow();
      // The menu still shows this pick: it shows what is stored once nothing
      // else on its way does.
      if (made.life === generation) menusChanged();
      return;
    }
    // The other menu's pick, if still on its way, starts nothing after this.
    picked = 0;
    promptPicked = false;
    drop();
    failedPick = again;
    // The pick had dropped the turn in flight.
    bringBack();
    deps.dispatch({ type: 'failed', problem: { kind: 'switch', detail: messageOf(error) } });
    showStored();
  };
  /** A pick is the latest action; one made right after another pick goes on with it. */
  const makePick = (): PickMade => {
    if (picked !== action || picksAsked) pickedSince = action + 1;
    picksAsked = false;
    picked = ++action;
    failedPick = null;
    drop();
    return { at: picked, life: generation };
  };
  let lastModelPick: { pick: ModelPick; made: PickMade } | null = null;
  let lastPromptPick: { id: string; made: PickMade } | null = null;
  const pickModel = createModelSwitcher({
    choose: deps.choose,
    chosen: () => {
      modelPicking = false;
      follow();
      catchUp();
    },
    failed: (error) => {
      modelPicking = false;
      // The newest pick is the one that reports.
      const last = lastModelPick;
      if (last !== null) pickFailed(error, () => switchModel(last.pick), last.made);
    },
  });
  const pickPrompt = createLatestOnly({
    send: deps.choosePrompt,
    settled: () => {
      promptPicking = false;
      follow();
      catchUp();
    },
    failed: (error) => {
      promptPicking = false;
      const last = lastPromptPick;
      if (last !== null) pickFailed(error, () => switchPrompt(last.id), last.made);
    },
  });

  function switchModel(pick: ModelPick) {
    lastModelPick = { pick, made: makePick() };
    deps.dispatch({ type: 'select', modelId: pick.id, model: pick.model, waiting });
    modelPicking = true;
    pickModel(pick);
  }

  function switchPrompt(id: string) {
    lastPromptPick = { id, made: makePick() };
    deps.dispatch({ type: 'selectPrompt', promptId: id, waiting });
    promptPicking = true;
    promptPicked = true;
    pickPrompt(id);
  }

  return {
    async open(opening = 'page') {
      gone = false;
      const opened = ++action;
      const current = () => opened === action;
      mode = opening;
      if (mode === 'selection') {
        deps.dispatch({ type: 'mode', mode });
        void start(SUMMARY);
        return;
      }
      let saved: SnapshotView = { status: 'none' };
      try {
        saved = await deps.restore();
      } catch (error) {
        if (!current()) return;
        deps.dispatch({
          type: 'snapshot',
          note: { kind: 'restore-failed', detail: messageOf(error) },
        });
      }
      // The user started something meanwhile (or the panel went away): the
      // saved conversation must not replace it.
      if (!current()) return;

      // Triggered again on a page with a conversation: restore it instead of
      // summarizing anew (docs/development-plan.md §4.4, decision 3).
      const exchanges = saved.status === 'found' ? toExchanges(saved.messages) : [];
      if (saved.status === 'found' && exchanges.length > 0) {
        transcript.restore(exchanges);
        deps.dispatch({ type: 'restored', exchanges, truncated: saved.truncated });
        void verifyRestored(exchanges);
        try {
          const setup = await deps.setup();
          if (current()) menus(setup);
        } catch {
          // The menu fills in with the next request.
        }
        return;
      }
      if (saved.status === 'evicted') {
        deps.dispatch({ type: 'snapshot', note: { kind: 'evicted' } });
      }
      // The settings may ask the panel to wait for the user. If they cannot
      // be read, the summary goes ahead and reports why it could not run.
      let setup: RunSetup | null = null;
      try {
        setup = await deps.setup();
      } catch {
        // `start` reads them again and says what went wrong.
      }
      if (!current()) return;
      if (setup !== null && !setup.autoSummarize) {
        waiting = true;
        menus(setup);
        deps.dispatch({ type: 'ready' });
        return;
      }
      void start(SUMMARY);
    },

    summarize() {
      // Waiting, with a pick on its way: the summary follows the pick, so it
      // reads the new default and the pick is not dropped (#27).
      if (waiting && (modelPicking || promptPicking) && picked === action) {
        waiting = false;
        failedPick = null;
        picksAsked = true;
        deps.dispatch({ type: 'start', question: null, keep: 0 });
        return;
      }
      restart();
    },

    ask(question) {
      const text = question.trim();
      const { length } = transcript.finished();
      if (text === '' || run !== null || length === 0) return false;
      void start({ question: text, keep: length });
      return true;
    },

    retry,

    stop() {
      // Once the request is out, the stream ends it and keeps what arrived.
      if (run !== null && run === requested) {
        run.abort();
        return;
      }
      // Before that (a pick on its way, the settings or the page being read)
      // the panel stops now, and nothing is sent afterwards: a pick still
      // settling finds it is no longer the latest action (#23).
      if (run === null && !modelPicking && !promptPicking) return;
      action += 1;
      promptPicked = false;
      drop();
      giveUp();
    },

    switchModel,

    switchPrompt,

    menusChanged,

    modelsChanged() {
      if (noModel && run === null) retry();
      else menusChanged();
    },

    dispose() {
      noModel = false;
      menusBehind = false;
      gone = true;
      action += 1;
      generation += 1;
      failedPick = null;
      drop();
    },
  };
}
