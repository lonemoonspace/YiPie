/**
 * Scrolls smoothly until the passage in `range`, which starts in a text node,
 * is in the middle of the window (docs/development-plan.md §4.6).
 *
 * The browser's own `scrollIntoView` centres an element, and decides while
 * that shows the passage too. In an article broken by `<br>` or a long
 * `<pre>`, the middle of the element can be far from the passage, and an
 * element with scrollbars of its own stays where it was scrolled to. There,
 * every box around the passage is scrolled by where the passage itself is (#88).
 *
 * Where to scroll is tried out, by jumping there and back before anything is
 * drawn, since it is hard to predict: a box may end early or snap, and a
 * `position: fixed` element does move with the page where something around it
 * has a transform.
 */
export function scrollRangeIntoView(range: Range): void {
  const holder = holderOf(range.startContainer as Text);
  if (holder === null) return;
  const boxes = scrollBoxes(holder);
  const from = boxes.map(positionOf);

  holder.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  if (!boxes.every((box) => shows(box, range))) {
    scrollEach(boxes, from, 'instant');
    for (const box of boxes) centre(box, range);
  }
  const goals = boxes.map(positionOf);
  scrollEach(boxes, from, 'instant');

  // When the quote is clicked again, the boxes may still have been on their way.
  // The jumps have stopped them, yet Chrome (140 to 159) drops a smooth scroll to
  // where the last one went, and they would stay halfway. Sent to the pixel
  // before it first, they go.
  const almost = goals.map((goal, index) => nudge(goal, from[index]!));
  scrollEach(boxes, almost, 'smooth');
  scrollEach(boxes, goals, 'smooth');
}

/** How far a box is scrolled. */
interface Position {
  top: number;
  left: number;
}

function positionOf({ element }: ScrollBox): Position {
  return { top: element.scrollTop, left: element.scrollLeft };
}

function scrollEach(
  boxes: readonly ScrollBox[],
  to: readonly Position[],
  behavior: ScrollBehavior,
): void {
  for (const [index, { element }] of boxes.entries()) {
    element.scrollTo({ ...to[index], behavior });
  }
}

/** The pixel before `goal` on the way from `from`. */
function nudge(goal: Position, from: Position): Position {
  return {
    top: goal.top + Math.sign(from.top - goal.top),
    left: goal.left + Math.sign(from.left - goal.left),
  };
}

function shows(box: ScrollBox, range: Range): boolean {
  const { down, across } = placeIn(box, range);
  return isInSight(down) && isInSight(across);
}

/** Jumps to where `box` shows the passage in its middle, as far as it goes. */
function centre(box: ScrollBox, range: Range): void {
  const { element, hides } = box;
  const { down, across } = placeIn(box, range);
  const before = positionOf(box);
  element.scrollBy({
    // The reader cannot scroll back a box that hides what does not fit, so it
    // stays as it is when it shows the passage already.
    top: hides && isInSight(down) ? 0 : toMiddle(down),
    left: isInSight(across) ? 0 : toMiddle(across),
    behavior: 'instant',
  });
  // Not everything in a box moves with it: a fixed dialog does not, for one.
  const after = placeIn(box, range);
  if (isSame(after.down, down) && isSame(after.across, across)) {
    element.scrollTo({ ...before, behavior: 'instant' });
  }
}

/** Where the passage is in what a box shows, along one axis, in the pixels the box scrolls by. */
interface Place {
  /** From the edge of the box to where the passage begins. */
  at: number;
  size: number;
  /** How much the box shows. */
  room: number;
}

/** Positions come in fractions of a pixel, and rounded where a box scrolls. */
const ROUNDING = 1;

function isInSight({ at, size, room }: Place): boolean {
  return at >= -ROUNDING && at + size <= room + ROUNDING;
}

/** How far to scroll to the middle of the passage, or to its beginning when it does not fit. */
function toMiddle({ at, size, room }: Place): number {
  return at - Math.max(0, (room - size) / 2);
}

function isSame(a: Place, b: Place): boolean {
  return Math.abs(a.at - b.at) < ROUNDING;
}

function placeIn(
  { element, isPage, frames }: ScrollBox,
  range: Range,
): { down: Place; across: Place } {
  const whole = range.getBoundingClientRect();
  // Sideways its first line counts, since the next ones begin at the left edge
  // again, and of a line too long for the box where it begins.
  const line = [...range.getClientRects()].find(({ width }) => width > 0) ?? whole;
  let { top } = whole;
  let { left } = line;
  for (const frame of frames) {
    const edge = frame.getBoundingClientRect();
    top += edge.top + frame.clientTop;
    left += edge.left + frame.clientLeft;
  }
  let scale = 1;
  if (!isPage) {
    const edge = element.getBoundingClientRect();
    // The page may show the box, and what is in it, larger or smaller.
    scale = edge.height / (element as HTMLElement).offsetHeight || 1;
    top = (top - edge.top) / scale - element.clientTop;
    left = (left - edge.left) / scale - element.clientLeft;
  }
  const { clientHeight, clientWidth } = element;
  return {
    down: { at: top, size: whole.height / scale, room: clientHeight },
    across: { at: left, size: Math.min(line.width / scale, clientWidth / 2), room: clientWidth },
  };
}

interface ScrollBox {
  element: Element;
  /** Whether it scrolls the whole window, and so shows what is in that. */
  isPage: boolean;
  /** Whether only a script can scroll it up and down (`overflow: hidden`). */
  hides: boolean;
  /** The frames between the passage and this box. */
  frames: readonly Element[];
}

/** Values of `overflow` that let a script scroll a box. Either both axes have one, or neither. */
const SCROLLABLE = /auto|scroll|hidden/;

/**
 * The boxes that scroll what is in `holder`, from the inside out: itself when
 * it does, then those around it, out of the shadow roots and the same-origin
 * frames that the search for the passage goes into (`scroll-to-text.ts`).
 */
function scrollBoxes(holder: Element): ScrollBox[] {
  const boxes: ScrollBox[] = [];
  let frames: readonly Element[] = [];
  let element: Element | null = holder;
  while (element !== null) {
    const isPage = element === element.ownerDocument.scrollingElement;
    const overflow = styleOf(element)?.overflowY ?? '';
    const isLarger =
      element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth;
    if (isPage || (SCROLLABLE.test(overflow) && isLarger)) {
      boxes.push({ element, isPage, hides: overflow === 'hidden', frames });
    }
    const around: Element | null = parentInLayout(element);
    if (around !== null) {
      element = around;
      continue;
    }
    const frame = frameAround(element);
    if (frame !== null) frames = [...frames, frame];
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
