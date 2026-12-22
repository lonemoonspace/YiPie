/**
 * Scrolls smoothly until the passage in `range`, which starts in a text node,
 * is in the middle of the window (docs/development-plan.md §4.6).
 *
 * The browser's own `scrollIntoView` centres an element, and is used while
 * that shows the passage too. In an article broken by `<br>` or a long
 * `<pre>`, the middle of the element can be far from the passage, and an
 * element with a scrollbar of its own stays where it was scrolled to. There,
 * every box around the passage is moved by where the passage itself is (#88).
 */
export function scrollRangeIntoView(range: Range): void {
  const holder = holderOf(range.startContainer as Text);
  if (holder === null) return;
  const boxes = scrollBoxes(holder);

  const { top: start, height: size } = holder.getBoundingClientRect();
  const middle = start + size / 2;
  const showsWithHolder = ({ box }: ScrollBox) => {
    const { top, bottom } = range.getBoundingClientRect();
    return Math.max(middle - top, bottom - middle) <= box.clientHeight / 2;
  };
  if (boxes.every(showsWithHolder)) {
    holder.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    return;
  }

  const { top, height } = range.getBoundingClientRect();
  /** Where the passage will be once the boxes inside the one at hand have scrolled. */
  let at = top;
  for (const { box, edge, hides } of boxes) {
    const room = box.clientHeight - height;
    // The reader cannot scroll back a box that hides what does not fit, so it
    // stays as it is when it shows the passage already.
    if (hides && at >= edge && at - edge <= room) continue;
    // A passage taller than the box shows from its beginning.
    at -= scrollSmoothly(box, at - edge - Math.max(0, room / 2));
  }
}

interface ScrollBox {
  box: Element;
  /** The upper edge of what it shows, in the coordinates of the window the passage is in. */
  edge: number;
  /** Whether only a script can scroll it (`overflow: hidden`). */
  hides: boolean;
}

/** Values of `overflow-y` that let a script scroll a box. */
const SCROLLABLE = /auto|scroll|hidden/;

/**
 * The boxes that scroll what is in `holder`, from the inside out: itself when
 * it does, then those around it, out of the shadow roots and the same-origin
 * frames that the search for the passage goes into (`scroll-to-text.ts`).
 */
function scrollBoxes(holder: Element): ScrollBox[] {
  const boxes: ScrollBox[] = [];
  /** Where the window at hand begins, in the coordinates of the passage's own. */
  let origin = 0;
  let element: Element | null = holder;
  while (element !== null) {
    const style = styleOf(element);
    const overflow = style?.overflowY ?? '';
    const isPage = element === element.ownerDocument.scrollingElement;
    if (isPage || (SCROLLABLE.test(overflow) && element.scrollHeight > element.clientHeight)) {
      const edge = isPage ? 0 : element.getBoundingClientRect().top + element.clientTop;
      boxes.push({ box: element, edge: origin + edge, hides: overflow === 'hidden' });
    }
    // Scrolling what is around a fixed element does not move it.
    const around: Element | null = style?.position === 'fixed' ? null : parentInLayout(element);
    if (around !== null) {
      element = around;
      continue;
    }
    const frame = frameAround(element);
    if (frame !== null) origin -= frame.getBoundingClientRect().top + frame.clientTop;
    element = frame;
  }
  return boxes;
}

/** The nearest element around `text` that has a box of its own (not `display: contents`). */
function holderOf(text: Text): Element | null {
  let holder = parentInLayout(text);
  while (holder !== null && styleOf(holder)?.display === 'contents') {
    holder = parentInLayout(holder);
  }
  return holder;
}

/** What `node` is laid out in: its slot, its parent, or the host of the shadow root it is in. */
function parentInLayout(node: Element | Text): Element | null {
  const root = node.getRootNode() as Partial<ShadowRoot>;
  return node.assignedSlot ?? node.parentElement ?? root.host ?? null;
}

/** The frame whose document `element` is in; null in the page itself. */
function frameAround(element: Element): Element | null {
  return element.ownerDocument.defaultView?.frameElement ?? null;
}

function styleOf(element: Element): CSSStyleDeclaration | undefined {
  return element.ownerDocument.defaultView?.getComputedStyle(element);
}

/**
 * Scrolls `box` smoothly by `distance`, as far as it goes, and returns how
 * far that is. It jumps there and back first, before anything is drawn: the
 * browser knows best where a box ends, which of `<html>` and `<body>`
 * scrolls, and where scroll snapping stops.
 */
function scrollSmoothly(box: Element, distance: number): number {
  const from = box.scrollTop;
  box.scrollBy({ top: distance, behavior: 'instant' });
  const to = box.scrollTop;
  box.scrollTo({ top: from, behavior: 'instant' });
  box.scrollTo({ top: to, behavior: 'smooth' });
  return to - from;
}
