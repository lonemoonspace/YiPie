import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GENERAL_SETTINGS_KEY, type GeneralSettingsPatch } from '@/contract/general-settings';
import type { GeneralSettingsView } from '@/contract/rpc';
import { callRpc } from '@/platform/rpc/client';
import { onStoredChange } from '@/platform/storage/watch';

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; quarantined: boolean }
  | { kind: 'failed'; message: string };

export interface GeneralSettingsState {
  view: GeneralSettingsView | null;
  loadError: string | null;
  save: SaveState;
  update: (patch: GeneralSettingsPatch) => Promise<void>;
}

/**
 * Reads general settings through the background and writes them back one
 * field at a time. Writes never happen here directly: they are RPCs, so the
 * background's single queue orders them.
 */
export function useGeneralSettings(): GeneralSettingsState {
  const [view, setView] = useState<GeneralSettingsView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  // The change being saved shows at once: a controlled checkbox would
  // otherwise spring back until the background answers.
  const [pending, setPending] = useState<GeneralSettingsPatch | null>(null);
  // Changes made in quick succession are all shown until the newest is
  // answered, and only its answer counts: an earlier one that arrives late
  // must not take away a later change's value, or what came of it (#74). The
  // settings page disables its controls meanwhile and makes one at a time.
  const newest = useRef(0);
  /** The read whose answer counts: the newest, null once that is here. */
  const awaited = useRef<symbol | null>(null);

  // One that succeeds takes back an earlier failure (#74).
  const read = useCallback(() => {
    const ticket = Symbol('read');
    awaited.current = ticket;
    /** Whether the answer just in is the one that counts. */
    const counts = () => {
      if (awaited.current !== ticket) return false;
      awaited.current = null;
      return true;
    };
    callRpc('settings.get', {}).then(
      (loaded) => {
        if (!counts()) return;
        setView(loaded);
        setLoadError(null);
      },
      (error: unknown) => counts() && setLoadError(messageOf(error)),
    );
  }, []);

  // Read again when another tab changes them (#30).
  useEffect(() => {
    read();
    const stop = onStoredChange([GENERAL_SETTINGS_KEY], read);
    return () => {
      awaited.current = null;
      stop();
    };
  }, [read]);

  const update = useCallback(
    async (patch: GeneralSettingsPatch) => {
      const ticket = ++newest.current;
      const isNewest = () => ticket === newest.current;
      setSave({ kind: 'saving' });
      setPending((shown) => ({ ...shown, ...patch }));
      try {
        const saved = await callRpc('settings.patch', patch);
        if (!isNewest()) return;
        setView(saved);
        setLoadError(null);
        setSave({ kind: 'saved', quarantined: saved.quarantined });
        // A read still on its way may bring what they were before the change.
        if (awaited.current !== null) read();
      } catch (error) {
        if (isNewest()) setSave({ kind: 'failed', message: messageOf(error) });
      } finally {
        if (isNewest()) setPending(null);
      }
    },
    [read],
  );

  const shown = useMemo(
    () =>
      view === null || pending === null
        ? view
        : { ...view, settings: { ...view.settings, ...pending } },
    [view, pending],
  );

  return { view: shown, loadError, save, update };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
