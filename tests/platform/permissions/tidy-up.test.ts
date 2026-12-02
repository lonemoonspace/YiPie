import { describe, expect, it, vi } from 'vitest';
import {
  isSettingsPageOpen,
  tidyUpAccess,
  type ClientsLike,
  type TidyUpEvents,
} from '@/platform/permissions/tidy-up';

const ORIGIN = 'chrome-extension://abcdefghijklmnop';

function clients(...urls: string[]) {
  return {
    matchAll: vi.fn(() => Promise.resolve(urls.map((url) => ({ url })))),
  } satisfies ClientsLike;
}

describe('isSettingsPageOpen', () => {
  it('finds a settings page, the first-run view included, among the pages of the extension', async () => {
    expect(await isSettingsPageOpen(clients(`${ORIGIN}/options.html`))).toBe(true);
    expect(await isSettingsPageOpen(clients(`${ORIGIN}/options.html#welcome/local`))).toBe(true);
  });

  it('does not count the panel or nothing at all', async () => {
    const api = clients(`${ORIGIN}/panel.html?nonce=x`);
    expect(await isSettingsPageOpen(api)).toBe(false);
    expect(api.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
    expect(await isSettingsPageOpen(clients())).toBe(false);
  });

  it('says yes when it cannot tell, so access is left alone', async () => {
    expect(await isSettingsPageOpen(undefined)).toBe(true);
  });

  it('rejects on a page address it cannot read, which the tidy-up takes as no answer', async () => {
    await expect(isSettingsPageOpen(clients('not an address'))).rejects.toThrow();
  });
});

function fakeEvents() {
  const listeners: Record<keyof TidyUpEvents, (() => void)[]> = {
    onStartup: [],
    onUpdated: [],
    onTabClosed: [],
  };
  const events: TidyUpEvents = {
    onStartup: (listener) => listeners.onStartup.push(listener),
    onUpdated: (listener) => listeners.onUpdated.push(listener),
    onTabClosed: (listener) => listeners.onTabClosed.push(listener),
  };
  const fire = (name: keyof TidyUpEvents) => {
    for (const listener of listeners[name]) listener();
  };
  return { events, fire };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('tidyUpAccess (#50)', () => {
  it('gives access back when a tab closes, the browser starts or the extension updates', async () => {
    const { events, fire } = fakeEvents();
    const release = vi.fn(() => Promise.resolve());
    tidyUpAccess(release, {
      events,
      settingsPageOpen: () => Promise.resolve(false),
      settle: () => Promise.resolve(),
    });

    fire('onTabClosed');
    fire('onStartup');
    fire('onUpdated');
    await settled();

    expect(release).toHaveBeenCalledTimes(3);
  });

  it('gives a closed tab time to leave the list of pages before it looks', async () => {
    const { events, fire } = fakeEvents();
    const release = vi.fn(() => Promise.resolve());
    const settingsPageOpen = vi.fn(() => Promise.resolve(false));
    let settle = () => {};
    tidyUpAccess(release, {
      events,
      settingsPageOpen,
      settle: () => new Promise<void>((resolve) => (settle = resolve)),
    });

    fire('onTabClosed');
    await settled();
    expect(settingsPageOpen).not.toHaveBeenCalled();

    settle();
    await settled();
    expect(settingsPageOpen).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('waits while a settings page is open: it may be testing a service it has not saved', async () => {
    const { events, fire } = fakeEvents();
    const release = vi.fn(() => Promise.resolve());
    let open = true;
    tidyUpAccess(release, {
      events,
      settingsPageOpen: () => Promise.resolve(open),
      settle: () => Promise.resolve(),
    });

    fire('onTabClosed');
    await settled();
    expect(release).not.toHaveBeenCalled();

    open = false;
    fire('onTabClosed');
    await settled();
    expect(release).toHaveBeenCalledOnce();
  });

  it('logs a failure rather than letting it reject', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { events, fire } = fakeEvents();
    tidyUpAccess(() => Promise.reject(new Error('storage gone')), {
      events,
      settingsPageOpen: () => Promise.resolve(false),
    });

    fire('onStartup');
    await settled();

    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('gives nothing back when it cannot tell whether a settings page is open', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { events, fire } = fakeEvents();
    const release = vi.fn(() => Promise.resolve());
    tidyUpAccess(release, {
      events,
      settingsPageOpen: () => isSettingsPageOpen(clients('not an address')),
    });

    fire('onStartup');
    await settled();

    expect(release).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
