import { browser } from 'wxt/browser';
import { SUMMARIZE_MENU_ITEM, SUMMARIZE_SELECTION_MENU_ITEM } from '@/contract/commands';
import type { TriggerWire } from '@/contract/rpc-wire';
import { t } from '@/domain/i18n/background';
import { PAGE_TRIGGER, type TabLike } from '@/platform/inject/inject';
import { createLogger } from '@/platform/logger';

const logger = createLogger('context-menu');

/** The parts of `runtime` and `contextMenus` the menu uses. */
export interface ContextMenuApi {
  onInstalled: (listener: () => void) => void;
  removeAll: () => Promise<void>;
  /** Settles once Chrome has added the item (its callback), rejecting on `lastError`. */
  create: (item: {
    id: string;
    title: string;
    contexts: ['page'] | ['selection'];
  }) => Promise<void>;
  update: (id: string, change: { title: string }) => Promise<void>;
  onClicked: (
    listener: (
      info: { menuItemId: string | number; selectionText?: string },
      tab: TabLike | undefined,
    ) => void,
  ) => void;
}

const browserApi: ContextMenuApi = {
  onInstalled: (listener) => browser.runtime.onInstalled.addListener(() => listener()),
  removeAll: () => browser.contextMenus.removeAll(),
  // Awaited, so `serially` really waits for the item to exist (#55).
  create: (item) =>
    new Promise<void>((resolve, reject) => {
      browser.contextMenus.create(item, () => {
        // Read here, or Chrome logs it as unchecked.
        const error = browser.runtime.lastError;
        if (error) reject(new Error(`Could not add the menu item ${item.id}: ${error.message}`));
        else resolve();
      });
    }),
  update: async (id, change) => {
    await browser.contextMenus.update(id, change);
  },
  onClicked: (listener) =>
    browser.contextMenus.onClicked.addListener((info, tab) => listener(info, tab)),
};

/** The menu items with their titles in the current interface language. */
function items(): { id: string; title: string; contexts: ['page'] | ['selection'] }[] {
  return [
    { id: SUMMARIZE_MENU_ITEM, title: t('menu.summarizePage'), contexts: ['page'] },
    {
      id: SUMMARIZE_SELECTION_MENU_ITEM,
      title: t('menu.summarizeSelection'),
      contexts: ['selection'],
    },
  ];
}

/**
 * Menu changes run one after another: the setup on install and the retitling
 * at start can otherwise interleave (an update before the item exists, or
 * between clearing and re-creating). A failure is logged and does not stop
 * the next change.
 */
let pending: Promise<void> = Promise.resolve();
function serially(work: () => Promise<void>, failure: string): Promise<void> {
  const next = pending.then(work).catch((error: unknown) => logger.error(failure, error));
  pending = next;
  return next;
}

/**
 * The right-click menu: 「总结此页」 on the page (docs/development-plan.md
 * §4.4), 「总结选中内容」 on selected text (§4.6); each shows alone, so
 * Chrome lists it directly rather than in a submenu. A click grants
 * `activeTab` for the tab, like the toolbar icon. Chrome keeps menu items
 * across service-worker and browser restarts, with the titles they last had,
 * so they are created when the extension is installed or updated, after
 * clearing what an older version left, and retitled at every start: both in
 * the interface language once `localeReady` says the background knows it.
 * Call synchronously at service-worker start, so the click that woke the
 * worker is not missed.
 */
export function onContextMenu(
  open: (tab: TabLike, trigger: TriggerWire) => void,
  api: ContextMenuApi = browserApi,
  localeReady: () => Promise<void> = () => Promise.resolve(),
): void {
  api.onInstalled(() => {
    void serially(async () => {
      await Promise.all([api.removeAll(), localeReady()]);
      await Promise.all(items().map((item) => api.create(item)));
    }, 'Could not set up the menu:');
  });
  // The titles kept from before this start may be in another language: the
  // worker's own starts in Chinese until the settings are read.
  void localeReady().then(() => retitleContextMenu(api));
  api.onClicked(({ menuItemId, selectionText }, tab) => {
    if (tab === undefined) return;
    if (menuItemId === SUMMARIZE_MENU_ITEM) open(tab, PAGE_TRIGGER);
    if (menuItemId === SUMMARIZE_SELECTION_MENU_ITEM) {
      open(tab, { mode: 'selection', selectionText: selectionText ?? '' });
    }
  });
}

/**
 * Gives the menu items their titles in the interface language now in use;
 * an item that is missing (the update is refused) is created. Never rejects.
 */
export function retitleContextMenu(api: ContextMenuApi = browserApi): Promise<void> {
  return serially(async () => {
    await Promise.all(
      items().map((item) =>
        api.update(item.id, { title: item.title }).catch(() => api.create(item)),
      ),
    );
  }, 'Could not retitle the menu:');
}
