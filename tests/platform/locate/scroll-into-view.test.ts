// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scrollRangeIntoView } from '@/platform/locate/scroll-into-view';

/** How tall the window is in these tests. */
const WINDOW = 800;

/** Puts `element` (or a range) at `top` in its window: jsdom lays nothing out. */
function place(target: Element | Range, top: number, height: number): void {
  target.getBoundingClientRect = () => ({ top, height, bottom: top + height }) as DOMRect;
}

/**
 * Lets `box` scroll through `content` pixels, `height` of them at a time, and
 * records where it is sent smoothly. As in a browser, a jump is there at once
 * and stops where the content ends, and a smooth scroll has yet to begin.
 */
function scrolls(box: Element, height: number, content: number, from = 0): number[] {
  let at = from;
  const sent: number[] = [];
  const to = ({ top = at, behavior }: ScrollToOptions) => {
    const end = Math.min(Math.max(top, 0), content - height);
    if (behavior === 'instant') at = end;
    else if (end !== at) sent.push(end);
  };
  Object.defineProperties(box, {
    clientHeight: { configurable: true, value: height },
    scrollHeight: { configurable: true, value: content },
    scrollTop: { configurable: true, get: () => at },
    scrollTo: { configurable: true, value: to },
    scrollBy: {
      configurable: true,
      value: ({ top = 0, behavior }: ScrollToOptions) => to({ top: at + top, behavior }),
    },
  });
  return sent;
}

/** A range over the first text in `element`, `height` pixels tall at `top`. */
function passageIn(element: Node, top: number, height = 20): Range {
  const range = element.ownerDocument!.createRange();
  range.selectNodeContents(element.firstChild!);
  place(range, top, height);
  return range;
}

/** Makes the page (or a frame's) scroll through `content` pixels. */
function pageScrolls(doc: Document, content: number, from = 0): number[] {
  Object.defineProperty(doc, 'scrollingElement', {
    configurable: true,
    value: doc.documentElement,
  });
  return scrolls(doc.documentElement, WINDOW, content, from);
}

/** Fills the page and returns the element with the id `holder`, whose own `scrollIntoView` is a spy. */
function open(html: string) {
  document.body.innerHTML = html;
  const holder = document.getElementById('holder') as HTMLElement;
  const native = vi.fn();
  holder.scrollIntoView = native;
  return { holder, native };
}

describe('scrollRangeIntoView', () => {
  let page: number[];
  beforeEach(() => {
    page = pageScrolls(document, 20_000);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('leaves it to the browser while the element shows the passage', () => {
    const { holder, native } = open('<p id="holder">要找的话</p>');
    place(holder, 5_000, 300);

    scrollRangeIntoView(passageIn(holder, 5_250));

    expect(native).toHaveBeenCalledExactlyOnceWith({ block: 'center', behavior: 'smooth' });
    expect(page).toEqual([]);
  });

  it('goes to the passage itself in an element taller than the window (#88)', () => {
    const { holder, native } = open('<div id="holder">要找的话<br>别的话</div>');
    place(holder, 0, 19_000);

    scrollRangeIntoView(passageIn(holder, 5_000));

    // The middle of the passage, 5,010, in the middle of the window.
    expect(page).toEqual([5_010 - WINDOW / 2]);
    expect(native).not.toHaveBeenCalled();
  });

  it('goes to a passage that runs far out of its element', () => {
    // `body { height: 100% }`, with all the text right in it.
    const { holder } = open('<div id="holder">要找的话</div>');
    place(holder, 0, WINDOW);

    scrollRangeIntoView(passageIn(holder, 5_000));

    expect(page).toEqual([5_010 - WINDOW / 2]);
  });

  it('shows a passage taller than the window from its beginning', () => {
    const { holder } = open('<div id="holder">要找的话</div>');
    place(holder, 0, 19_000);

    scrollRangeIntoView(passageIn(holder, 5_000, 3_000));

    expect(page).toEqual([5_000]);
  });

  it('scrolls an element with a scrollbar of its own, then the page (#88)', () => {
    const { holder, native } = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, 2_000, 300);
    const inner = scrolls(holder, 300, 9_000);

    scrollRangeIntoView(passageIn(holder, 2_000 + 4_000));

    // First to the middle of the element, then that to the middle of the window.
    expect(inner).toEqual([4_010 - 150]);
    expect(page).toEqual([2_150 - WINDOW / 2]);
    expect(native).not.toHaveBeenCalled();
  });

  it('makes up in the page for a box that ends too early', () => {
    const { holder } = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, 2_000, 300);
    const inner = scrolls(holder, 300, 4_100);

    scrollRangeIntoView(passageIn(holder, 2_000 + 4_000));

    // The box stops at 3,800 with the passage 200 below its upper edge.
    expect(inner).toEqual([3_800]);
    expect(page).toEqual([2_210 - WINDOW / 2]);
  });

  it('scrolls a box that hides the rest only when it hides the passage', () => {
    const { holder } = open(
      '<div id="box" style="overflow-y: hidden"><div id="holder">要找的话</div></div>',
    );
    const box = document.getElementById('box') as HTMLElement;
    place(box, 2_000, 300);
    place(holder, 2_000, 9_000);
    const inner = scrolls(box, 300, 9_000);

    scrollRangeIntoView(passageIn(holder, 2_250));
    expect(inner).toEqual([]);
    expect(page).toEqual([2_260 - WINDOW / 2]);

    scrollRangeIntoView(passageIn(holder, 2_000 + 4_000));
    expect(inner).toEqual([4_010 - 150]);
  });

  it('leaves the page alone behind a fixed dialog', () => {
    const page = pageScrolls(document, 20_000, 5_000);
    const { holder } = open(
      '<div id="box" style="position: fixed; overflow-y: scroll"><div id="holder">要找的话</div></div>',
    );
    const box = document.getElementById('box') as HTMLElement;
    place(box, 20, 600);
    place(holder, 20, 9_000);
    const dialog = scrolls(box, 600, 9_000);

    scrollRangeIntoView(passageIn(holder, 20 + 4_000));

    expect(dialog).toEqual([4_010 - 300]);
    expect(page).toEqual([]);
  });

  it('looks past an element that has no box of its own', () => {
    // Scrolling to one does nothing, and it has no middle: it reports zeros.
    const page = pageScrolls(document, 20_000, 5_000);
    const { holder, native } = open(
      '<div id="outer"><x-island id="holder" style="display: contents">要找的话</x-island></div>',
    );
    place(document.getElementById('outer') as HTMLElement, -4_000, 9_000);

    scrollRangeIntoView(passageIn(holder, -200));

    expect(page).toEqual([5_000 - 190 - WINDOW / 2]);
    expect(native).not.toHaveBeenCalled();
  });

  it('scrolls the box a component shows slotted text in', () => {
    const { holder } = open('<div id="holder">要找的话</div>');
    const shadow = holder.attachShadow({ mode: 'open' });
    shadow.innerHTML =
      '<div style="overflow-y: auto"><slot style="display: contents"></slot></div>';
    const box = shadow.querySelector('div') as HTMLElement;
    place(box, 1_000, 400);
    const inner = scrolls(box, 400, 9_000);

    scrollRangeIntoView(passageIn(holder, 1_000 + 4_000));

    expect(inner).toEqual([4_010 - 200]);
    expect(page).toEqual([1_200 - WINDOW / 2]);
  });

  it('scrolls a same-origin frame, then the page around it', () => {
    document.body.innerHTML = '<iframe></iframe>';
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const inner = frame.contentDocument as Document;
    inner.body.innerHTML = '<div>要找的话</div>';
    const holder = inner.querySelector('div') as HTMLElement;
    place(frame, 3_000, WINDOW);
    place(holder, 0, 9_000);
    const framed = pageScrolls(inner, 9_000);

    scrollRangeIntoView(passageIn(holder, 5_000));

    expect(framed).toEqual([5_010 - WINDOW / 2]);
    expect(page).toEqual([3_000]);
  });
});
