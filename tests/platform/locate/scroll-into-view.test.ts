// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scrollRangeIntoView } from '@/platform/locate/scroll-into-view';

/** How much the window shows in these tests. */
const WINDOW = { height: 800, width: 1_000 };

interface Position {
  top: number;
  left: number;
}

const same = (a: Position, b: Position) => a.top === b.top && a.left === b.left;

/** A box that scrolls, played by `scrolls`. */
interface Scroller {
  /** Where it is on its way to, null while it stays. */
  goal(): Position | null;
  /** How far what is in it has moved since the test laid it out, in the window's pixels. */
  moved(): Position;
}

let scrollers: Scroller[] = [];

/**
 * Lets `box` scroll through `content`, as a browser does: a jump is there at
 * once and stops where the content ends, a smooth scroll has yet to begin when
 * the test looks. `scale` is how large the page shows the box.
 */
function scrolls(
  box: Element,
  {
    height = WINDOW.height,
    width = WINDOW.width,
    content,
    from = {},
    scale = 1,
  }: {
    height?: number;
    width?: number;
    content: { height?: number; width?: number };
    from?: Partial<Position>;
    scale?: number;
  },
): Scroller {
  const start = { top: 0, left: 0, ...from };
  const all = { height, width, ...content };
  let at = start;
  let running: Position | null = null;
  let last: Position | null = null;
  const scrollTo = ({ top = at.top, left = at.left, behavior }: ScrollToOptions) => {
    const end = {
      top: Math.min(Math.max(top, 0), all.height - height),
      left: Math.min(Math.max(left, 0), all.width - width),
    };
    if (behavior === 'instant') {
      at = end;
      running = null;
      return;
    }
    // Chrome drops a smooth scroll to where the one before went, even when a
    // jump has stopped that one on its way.
    if (last !== null && same(last, end)) return;
    last = end;
    running = same(end, at) ? null : end;
  };
  Object.defineProperties(box, {
    clientHeight: { configurable: true, value: height },
    clientWidth: { configurable: true, value: width },
    offsetHeight: { configurable: true, value: height },
    scrollHeight: { configurable: true, value: all.height },
    scrollWidth: { configurable: true, value: all.width },
    scrollTop: { configurable: true, get: () => at.top },
    scrollLeft: { configurable: true, get: () => at.left },
    scrollTo: { configurable: true, value: scrollTo },
    scrollBy: {
      configurable: true,
      value: ({ top = 0, left = 0, behavior }: ScrollToOptions) =>
        scrollTo({ top: at.top + top, left: at.left + left, behavior }),
    },
  });
  const scroller: Scroller = {
    goal: () => running,
    moved: () => ({ top: (at.top - start.top) * scale, left: (at.left - start.left) * scale }),
  };
  scrollers.push(scroller);
  return scroller;
}

interface Box {
  top: number;
  height: number;
  left?: number;
  width?: number;
}

/**
 * Puts `target` where the window shows it at first; it moves as the boxes it
 * is `inside` scroll. jsdom lays nothing out. A range may have several `lines`.
 */
function place(target: Element | Range, inside: Scroller[], ...lines: Box[]): void {
  const now = ({ top, height, left = 0, width = 100 }: Box): DOMRect => {
    const x = left - inside.reduce((sum, box) => sum + box.moved().left, 0);
    const y = top - inside.reduce((sum, box) => sum + box.moved().top, 0);
    return new DOMRect(x, y, width, height);
  };
  target.getClientRects = () => lines.map(now) as unknown as DOMRectList;
  target.getBoundingClientRect = () => {
    const rects = lines.map(now);
    const top = Math.min(...rects.map((rect) => rect.top));
    const left = Math.min(...rects.map((rect) => rect.left));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    const right = Math.max(...rects.map((rect) => rect.right));
    return new DOMRect(left, top, right - left, bottom - top);
  };
}

/** A range over the first text in `element`, 20 pixels tall unless its `lines` say otherwise. */
function passageIn(
  element: Node,
  inside: Scroller[],
  ...lines: (Omit<Box, 'height'> & { height?: number })[]
): Range {
  const range = element.ownerDocument!.createRange();
  range.selectNodeContents(element.firstChild!);
  place(range, inside, ...lines.map((line) => ({ height: 20, ...line })));
  return range;
}

/** Makes the page (or a frame's) scroll through `content`. */
function pageScrolls(
  doc: Document,
  content: { height?: number; width?: number },
  from: Partial<Position> = {},
): Scroller {
  Object.defineProperty(doc, 'scrollingElement', {
    configurable: true,
    value: doc.documentElement,
  });
  return scrolls(doc.documentElement, { content, from });
}

/** Fills the page and returns the element with the id `holder`, which the browser can centre. */
function open(html: string): HTMLElement {
  document.body.innerHTML = html;
  const holder = byId('holder');
  holder.scrollIntoView = (options) => {
    const { block, behavior } = options as ScrollIntoViewOptions;
    expect(block).toBe('center');
    const { top, height } = holder.getBoundingClientRect();
    document.documentElement.scrollBy({ top: top + height / 2 - WINDOW.height / 2, behavior });
  };
  return holder;
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;

/** Goes to the passage, and checks that the page is not seen to jump. */
function goTo(passage: Range): void {
  const before = scrollers.map((scroller) => scroller.moved());
  scrollRangeIntoView(passage);
  expect(scrollers.map((scroller) => scroller.moved())).toEqual(before);
}

describe('scrollRangeIntoView', () => {
  let page: Scroller;
  beforeEach(() => {
    scrollers = [];
    page = pageScrolls(document, { height: 20_000 });
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('leaves it to the browser while the element shows the passage', () => {
    const holder = open('<p id="holder">要找的话</p>');
    place(holder, [page], { top: 5_000, height: 300 });

    goTo(passageIn(holder, [page], { top: 5_250 }));

    // The middle of the element, 5,150, in the middle of the window.
    expect(page.goal()).toEqual({ top: 5_150 - 400, left: 0 });
  });

  it('goes to the passage itself in an element taller than the window (#88)', () => {
    const holder = open('<div id="holder">要找的话<br>别的话</div>');
    place(holder, [page], { top: 0, height: 19_000 });

    goTo(passageIn(holder, [page], { top: 5_000 }));

    // The middle of the passage, 5,010, in the middle of the window.
    expect(page.goal()).toEqual({ top: 5_010 - 400, left: 0 });
  });

  it('goes there again when the quote is clicked twice', () => {
    const holder = open('<div id="holder">要找的话<br>别的话</div>');
    place(holder, [page], { top: 0, height: 19_000 });
    const passage = passageIn(holder, [page], { top: 5_000 });

    goTo(passage);
    goTo(passage);

    expect(page.goal()).toEqual({ top: 5_010 - 400, left: 0 });
  });

  it('goes to a passage that runs far out of its element', () => {
    // `body { height: 100% }`, with all the text right in it.
    const holder = open('<div id="holder">要找的话</div>');
    place(holder, [page], { top: 0, height: WINDOW.height });

    goTo(passageIn(holder, [page], { top: 5_000 }));

    expect(page.goal()).toEqual({ top: 5_010 - 400, left: 0 });
  });

  it('shows a passage taller than the window from its beginning', () => {
    const holder = open('<div id="holder">要找的话</div>');
    place(holder, [page], { top: 0, height: 19_000 });

    goTo(passageIn(holder, [page], { top: 5_000, height: 3_000 }));

    expect(page.goal()).toEqual({ top: 5_000, left: 0 });
  });

  it('scrolls an element with a scrollbar of its own, then the page (#88)', () => {
    const holder = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, [page], { top: 2_000, height: 300 });
    const inner = scrolls(holder, { height: 300, content: { height: 9_000 } });

    goTo(passageIn(holder, [inner, page], { top: 2_000 + 4_000 }));

    // First to the middle of the element, then that to the middle of the window.
    expect(inner.goal()).toEqual({ top: 4_010 - 150, left: 0 });
    expect(page.goal()).toEqual({ top: 2_150 - 400, left: 0 });
  });

  it('makes up in the page for a box that ends too early', () => {
    const holder = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, [page], { top: 2_000, height: 300 });
    const inner = scrolls(holder, { height: 300, content: { height: 4_100 } });

    goTo(passageIn(holder, [inner, page], { top: 2_000 + 4_000 }));

    // The box stops at 3,800 with the passage 200 below its upper edge.
    expect(inner.goal()).toEqual({ top: 3_800, left: 0 });
    expect(page.goal()).toEqual({ top: 2_210 - 400, left: 0 });
  });

  it('scrolls a box that hides the rest only when it hides the passage', () => {
    const holder = open(
      '<div id="box" style="overflow-y: hidden"><div id="holder">要找的话</div></div>',
    );
    place(byId('box'), [page], { top: 2_000, height: 300 });
    const inner = scrolls(byId('box'), { height: 300, content: { height: 9_000 } });
    place(holder, [inner, page], { top: 2_000, height: 9_000 });

    goTo(passageIn(holder, [inner, page], { top: 2_250 }));
    expect(inner.goal()).toBeNull();
    expect(page.goal()).toEqual({ top: 2_260 - 400, left: 0 });

    goTo(passageIn(holder, [inner, page], { top: 2_000 + 4_000 }));
    expect(inner.goal()).toEqual({ top: 4_010 - 150, left: 0 });
  });

  it('scrolls a box sideways too, where a long line runs out of it (#88)', () => {
    const holder = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, [page], { top: 2_000, height: 300, width: 600 });
    const content = { height: 9_000, width: 9_000 };
    const inner = scrolls(holder, { height: 300, width: 600, content });

    goTo(passageIn(holder, [inner, page], { top: 2_000 + 4_000, left: 3_000, width: 200 }));
    expect(inner.goal()).toEqual({ top: 4_010 - 150, left: 3_100 - 300 });
    expect(page.goal()).toEqual({ top: 2_150 - 400, left: 0 });

    // Where the element itself fits in the window, too.
    goTo(passageIn(holder, [inner, page], { top: 2_100, left: 3_000, width: 200 }));
    expect(inner.goal()).toEqual({ top: 0, left: 3_100 - 300 });
  });

  it('goes sideways to where the passage begins when it is longer than its box', () => {
    const holder = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, [page], { top: 2_000, height: 300, width: 600 });
    const inner = scrolls(holder, { height: 300, width: 600, content: { width: 9_000 } });

    goTo(passageIn(holder, [inner, page], { top: 2_100, left: 3_000, width: 5_000 }));
    // The first 300 pixels of it in the middle.
    expect(inner.goal()).toEqual({ top: 0, left: 3_150 - 300 });

    // Over two lines, the second from the left edge again.
    const lines = [
      { top: 2_100, left: 4_000, width: 5_000 },
      { top: 2_120, left: 0, width: 5_000 },
    ];
    goTo(passageIn(holder, [inner, page], ...lines));
    expect(inner.goal()).toEqual({ top: 0, left: 4_150 - 300 });
  });

  it('leaves a box where the reader scrolled it sideways while that shows the passage', () => {
    const holder = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, [page], { top: 2_000, height: 300, width: 600 });
    const content = { height: 9_000, width: 9_000 };
    const inner = scrolls(holder, { height: 300, width: 600, content, from: { left: 500 } });

    goTo(passageIn(holder, [inner, page], { top: 2_000 + 4_000, left: 390, width: 200 }));

    expect(inner.goal()).toEqual({ top: 4_010 - 150, left: 500 });
  });

  it('counts in the pixels of a box that the page shows smaller', () => {
    const holder = open('<pre id="holder" style="overflow-y: auto">要找的话</pre>');
    place(holder, [page], { top: 2_000, height: 150 });
    const inner = scrolls(holder, { height: 300, content: { height: 9_000 }, scale: 0.5 });

    goTo(passageIn(holder, [inner, page], { top: 2_000 + 4_000 * 0.5, height: 10 }));

    expect(inner.goal()).toEqual({ top: 4_010 - 150, left: 0 });
    expect(page.goal()).toEqual({ top: 2_075 - 400, left: 0 });
  });

  it('leaves the page alone behind a fixed dialog', () => {
    const behind = pageScrolls(document, { height: 20_000 }, { top: 5_000 });
    const holder = open(
      '<div id="box" style="position: fixed; overflow-y: scroll"><div id="holder">要找的话</div></div>',
    );
    place(byId('box'), [], { top: 20, height: 600 });
    const dialog = scrolls(byId('box'), { height: 600, content: { height: 9_000 } });
    place(holder, [dialog], { top: 20, height: 9_000 });

    goTo(passageIn(holder, [dialog], { top: 20 + 4_000 }));

    expect(dialog.goal()).toEqual({ top: 4_010 - 300, left: 0 });
    expect(behind.goal()).toBeNull();
  });

  it('scrolls the page to a fixed element that moves with it', () => {
    // As it does inside anything with a transform, a filter or `will-change`.
    const holder = open(
      '<div style="transform: translateZ(0)"><div id="box" style="position: fixed; overflow-y: scroll"><div id="holder">要找的话</div></div></div>',
    );
    place(byId('box'), [page], { top: 5_000, height: 600 });
    const inner = scrolls(byId('box'), { height: 600, content: { height: 9_000 } });
    place(holder, [inner, page], { top: 5_000, height: 9_000 });

    goTo(passageIn(holder, [inner, page], { top: 5_000 + 4_000 }));

    expect(inner.goal()).toEqual({ top: 4_010 - 300, left: 0 });
    expect(page.goal()).toEqual({ top: 5_300 - 400, left: 0 });
  });

  it('looks past an element that has no box of its own', () => {
    // Scrolling to one does nothing, and it has no middle: it reports zeros.
    const down = pageScrolls(document, { height: 20_000 }, { top: 5_000 });
    const holder = open(
      '<div id="outer"><x-island id="holder" style="display: contents">要找的话</x-island></div>',
    );
    place(byId('outer'), [down], { top: -4_000, height: 9_000 });

    goTo(passageIn(holder, [down], { top: -200 }));

    expect(down.goal()).toEqual({ top: 5_000 - 190 - 400, left: 0 });
  });

  it('scrolls the box a component shows slotted text in', () => {
    const holder = open('<div id="holder">要找的话</div>');
    const shadow = holder.attachShadow({ mode: 'open' });
    shadow.innerHTML =
      '<div style="overflow-y: auto"><slot style="display: contents"></slot></div>';
    const box = shadow.querySelector('div') as HTMLElement;
    place(box, [page], { top: 1_000, height: 400 });
    const inner = scrolls(box, { height: 400, content: { height: 9_000 } });

    goTo(passageIn(holder, [inner, page], { top: 1_000 + 4_000 }));

    expect(inner.goal()).toEqual({ top: 4_010 - 200, left: 0 });
    expect(page.goal()).toEqual({ top: 1_200 - 400, left: 0 });
  });

  it('scrolls a same-origin frame, then the page around it', () => {
    document.body.innerHTML = '<iframe></iframe>';
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const inner = frame.contentDocument as Document;
    inner.body.innerHTML = '<div>要找的话</div>';
    const holder = inner.querySelector('div') as HTMLElement;
    const framed = pageScrolls(inner, { height: 9_000 });
    place(frame, [page], { top: 3_000, height: WINDOW.height, width: WINDOW.width });
    place(holder, [framed], { top: 0, height: 9_000 });

    goTo(passageIn(holder, [framed], { top: 5_000 }));

    expect(framed.goal()).toEqual({ top: 5_010 - 400, left: 0 });
    expect(page.goal()).toEqual({ top: 3_000, left: 0 });
  });
});
