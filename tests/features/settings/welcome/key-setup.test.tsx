// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { t } from '@/domain/i18n';
import { KEY_SERVICES } from '@/domain/onboarding';
import { KeySetup } from '@/features/settings/welcome/key-setup';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const openai = KEY_SERVICES.filter(({ id }) => id === 'openai');

describe('the model chosen on the first-run page', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.spyOn(fakeBrowser.permissions, 'request').mockResolvedValue();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const button = (name: string) =>
    [...container.querySelectorAll('button')].find(({ textContent }) => textContent === name);

  /** Connects to a service that lists `models`. */
  const connect = async (models: string[]) => {
    const list = { data: models.map((id) => ({ id })) };
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(list)));
    act(() => root.render(<KeySetup services={openai} onDone={() => undefined} />));
    act(() => button(t('welcome.key.connect'))?.click());
    await vi.waitFor(async () => {
      await act(() => Promise.resolve());
      expect(container.querySelector('[data-result="listed"]')).not.toBeNull();
    });
  };

  it('is the newest of the families the service names, ready to be saved', async () => {
    await connect(['gpt-9-astra', 'gpt-6-luna']);

    expect(container.textContent).toContain(t('welcome.key.listed', { count: 2 }));
    expect(container.querySelector('select')?.value).toBe('gpt-6-luna');
    expect(button(t('welcome.key.save'))?.disabled).toBe(false);
  });

  it('is left to the user when a paid service lists none of them (#85)', async () => {
    await connect(['gpt-9-astra', 'gpt-9-astra-pro']);

    expect(container.textContent).toContain(t('welcome.key.listedChoose', { count: 2 }));
    const select = container.querySelector('select');
    expect(select?.value).toBe('');
    expect(select?.selectedOptions[0]?.textContent).toBe(t('model.fetch.choose', { count: 2 }));
    expect(button(t('welcome.key.save'))?.disabled).toBe(true);

    act(() => {
      select!.value = 'gpt-9-astra';
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(button(t('welcome.key.save'))?.disabled).toBe(false);
  });
});
