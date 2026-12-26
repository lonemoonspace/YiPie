// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GeneralSettings, type GeneralSettingsPatch } from '@/contract/general-settings';
import type { GeneralSettingsView, RpcRequest } from '@/contract/rpc';
import { GeneralSection } from '@/features/settings/general-section';
import {
  useGeneralSettings,
  type GeneralSettingsState,
} from '@/features/settings/use-general-settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const viewWith = (patch: GeneralSettingsPatch): GeneralSettingsView => ({
  settings: { ...GeneralSettings.parse({}), ...patch },
  status: 'ok',
  readOnly: false,
  quarantined: false,
  locale: 'zh-Hans',
});

/** What the page asked of the background, each answered when the test says. */
interface Call {
  method: string;
  answer: (view: GeneralSettingsView) => Promise<void>;
  fail: (message: string) => Promise<void>;
}

let calls: Call[];
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  fakeBrowser.reset();
  calls = [];
  // Stands in for the background.
  fakeBrowser.runtime.onMessage.addListener((request: RpcRequest, _sender, sendResponse) => {
    const reply = (value: unknown) =>
      act(() => {
        sendResponse(value);
        return Promise.resolve();
      });
    calls.push({
      method: request.method,
      answer: (value) => reply({ ok: true, value }),
      fail: (message) => reply({ ok: false, error: { code: 'internal', message } }),
    });
    return true;
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('the general settings', () => {
  it('show again once they can be read after a failure (#74)', async () => {
    act(() => root.render(<GeneralSection />));
    await calls[0]?.fail('后台还没就绪');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('后台还没就绪');

    // Another tab changes them: they are read again.
    await act(() => fakeBrowser.storage.local.set({ 'general-settings': {} }));
    expect(calls.map(({ method }) => method)).toEqual(['settings.get', 'settings.get']);
    await calls[1]?.answer(viewWith({ theme: 'dark' }));

    expect(container.querySelector('[role="alert"]')).toBeNull();
    const theme = container.querySelector<HTMLSelectElement>('#theme');
    expect(theme?.value).toBe('dark');
    expect(theme?.disabled).toBe(false);
  });
});

let state: GeneralSettingsState;
function Probe() {
  state = useGeneralSettings();
  return null;
}

describe('a change saved while the settings are being read', () => {
  it('is not taken back by the read, which is made again (#74)', async () => {
    act(() => root.render(<Probe />));
    await calls[0]?.answer(viewWith({}));
    // Another tab has changed them, and the answer takes its time.
    await act(() => fakeBrowser.storage.local.set({ 'general-settings': {} }));
    act(() => void state.update({ theme: 'dark' }));

    await calls[2]?.answer(viewWith({ theme: 'dark' }));
    await calls[1]?.answer(viewWith({}));
    expect(state.view?.settings.theme).toBe('dark');

    expect(calls.slice(1).map(({ method }) => method)).toEqual([
      'settings.get',
      'settings.patch',
      'settings.get',
    ]);
    await calls[3]?.answer(viewWith({ theme: 'dark', fontSize: 'large' }));
    expect(state.view?.settings).toMatchObject({ theme: 'dark', fontSize: 'large' });
  });
});

// The settings page disables its controls while a change is being saved, so
// there it takes one change at a time: this holds for whatever else uses them.
describe('two changes in quick succession', () => {
  beforeEach(async () => {
    act(() => root.render(<Probe />));
    await calls[0]?.answer(viewWith({}));
    act(() => {
      void state.update({ theme: 'dark' });
      void state.update({ fontSize: 'large' });
    });
  });

  it('keep the newer result when the older one fails late (#74)', async () => {
    await calls[2]?.answer(viewWith({ fontSize: 'large' }));
    await calls[1]?.fail('写入失败');

    expect(state.save).toEqual({ kind: 'saved', quarantined: false });
    expect(state.view?.settings).toMatchObject({ fontSize: 'large' });
  });

  it('keep the newer result when the older one arrives late (#74)', async () => {
    await calls[2]?.answer(viewWith({ theme: 'dark', fontSize: 'large' }));
    await calls[1]?.answer(viewWith({ theme: 'dark' }));

    expect(state.view?.settings).toMatchObject({ theme: 'dark', fontSize: 'large' });
  });

  it('show both until the newer one is answered, and its failure stays', async () => {
    expect(state.view?.settings).toMatchObject({ theme: 'dark', fontSize: 'large' });
    await calls[1]?.answer(viewWith({ theme: 'dark' }));
    expect(state.save).toEqual({ kind: 'saving' });
    expect(state.view?.settings).toMatchObject({ theme: 'dark', fontSize: 'large' });

    await calls[2]?.fail('写入失败');
    expect(state.save).toEqual({ kind: 'failed', message: '写入失败' });
  });
});
