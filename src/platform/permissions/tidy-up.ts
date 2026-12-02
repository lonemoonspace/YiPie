import { browser } from 'wxt/browser';
import { createLogger } from '@/platform/logger';

const logger = createLogger('permissions');

/** The moments at which access asked for and never used may be left over. */
export interface TidyUpEvents {
  /** The browser started with this profile. */
  onStartup(listener: () => void): void;
  /** The extension was updated to a new version. */
  onUpdated(listener: () => void): void;
  /** A tab closed: it may have been the last settings page. */
  onTabClosed(listener: () => void): void;
}

const browserEvents: TidyUpEvents = {
  onStartup: (listener) => browser.runtime.onStartup.addListener(listener),
  onUpdated: (listener) =>
    browser.runtime.onInstalled.addListener(({ reason }) => {
      if (reason === 'update') listener();
    }),
  // Needs no permission. Several listeners may share the event.
  onTabClosed: (listener) => browser.tabs.onRemoved.addListener(() => listener()),
};

/** The part of the service worker's `clients` used here. */
export interface ClientsLike {
  matchAll(options: {
    type: 'window';
    includeUncontrolled: boolean;
  }): Promise<readonly { url: string }[]>;
}

/**
 * Whether a settings page (the first-run page is one) is open in any tab. The
 * service worker sees every page of the extension as a window client, whether
 * it controls it or not. When it cannot tell, it says yes: the caller then
 * leaves the access alone.
 */
export async function isSettingsPageOpen(
  clients: ClientsLike | undefined = workerClients(),
): Promise<boolean> {
  if (clients === undefined) return true;
  const pages = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  return pages.some((page) => new URL(page.url).pathname === '/options.html');
}

/** The worker's `clients`; the type library of the extension's pages does not know it. */
function workerClients(): ClientsLike | undefined {
  const scope: object = globalThis;
  return 'clients' in scope ? (scope.clients as ClientsLike) : undefined;
}

/**
 * How long a closed tab is given to leave the worker's list of pages. In
 * Chromium 1243 it is gone before `tabs.onRemoved` arrives, but the extension
 * runs from Chrome 110, where the order is not known: a page still listed
 * would put the tidy-up off until the next event.
 */
export const TAB_CLOSE_SETTLE_MS = 500;

export interface TidyUpOptions {
  events?: TidyUpEvents;
  settingsPageOpen?: () => Promise<boolean>;
  /** Waits for a closed tab to leave the list of pages. Tests replace it. */
  settle?: () => Promise<void>;
}

/**
 * Gives back host access that was asked for and never saved with a
 * configuration (#50): the settings page's connection test, model fetch and
 * import, and the first-run page's detection of local servers, ask before
 * anything is saved. `release` gives back what no stored configuration needs
 * (`ModelConfigsService.releaseUnneededAccess`); it runs when a tab closes,
 * when the browser starts and when the extension is updated, each time only
 * if no settings page is open, since an open one may still be testing a
 * service it has not saved. Register synchronously at service-worker start,
 * so the event that woke the worker is not missed.
 */
export function tidyUpAccess(
  release: () => Promise<void>,
  {
    events = browserEvents,
    settingsPageOpen = isSettingsPageOpen,
    settle = () => new Promise((resolve) => setTimeout(resolve, TAB_CLOSE_SETTLE_MS)),
  }: TidyUpOptions = {},
): void {
  const tidy = (first: Promise<void> = Promise.resolve()) => {
    first
      .then(settingsPageOpen)
      .then((open) => (open ? undefined : release()))
      .catch((error: unknown) => logger.error('Could not give back unused access:', error));
  };
  events.onStartup(() => tidy());
  events.onUpdated(() => tidy());
  // The closed tab may have been the last settings page: give it a moment to
  // leave the list of pages, whatever order this browser reports them in.
  events.onTabClosed(() => tidy(settle()));
}
