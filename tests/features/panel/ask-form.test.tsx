// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskForm } from '@/features/panel/panel-app';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Renders the form and types `text` into its box, as a user would. */
function typed(ask: (question: string) => boolean, text: string) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<AskForm enabled ask={ask} />));
  const box = container.querySelector('textarea');
  if (box === null) throw new Error('no question box');
  act(() => {
    // Through the prototype's setter, as typing does: React watches the value.
    Reflect.set(HTMLTextAreaElement.prototype, 'value', text, box);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return box;
}

const send = () => act(() => container.querySelector<HTMLButtonElement>('button')?.click());

describe('AskForm', () => {
  it('empties the box once the question is taken', () => {
    const ask = vi.fn(() => true);
    const box = typed(ask, '还有呢？');

    send();

    expect(ask).toHaveBeenCalledWith('还有呢？');
    expect(box.value).toBe('');
  });

  it('keeps a question the conversation did not take in the box (#56)', () => {
    const ask = vi.fn(() => false);
    const box = typed(ask, '还有呢？');

    send();

    expect(ask).toHaveBeenCalledWith('还有呢？');
    expect(box.value).toBe('还有呢？');
  });
});
