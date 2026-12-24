// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  QUOTE_HIGHLIGHT,
  clearQuoteHighlight,
  locateQuote,
} from '@/platform/locate/scroll-to-text';

function pageWith(body: string): Document {
  const doc = document.implementation.createHTMLDocument('页面');
  doc.body.innerHTML = body;
  return doc;
}

/** A stand-in for `CSS.highlights` and `Highlight`, which jsdom lacks. */
function fakeHighlights() {
  const registry = new Map<string, Range>();
  return {
    registry,
    api: {
      highlights: {
        set: (name: string, highlight: unknown) => registry.set(name, highlight as Range),
        delete: (name: string) => registry.delete(name),
      },
      create: (range: Range) => range,
    },
  };
}

describe('locateQuote', () => {
  it('finds a passage across elements and highlights exactly it, without touching the DOM', () => {
    const doc = pageWith(
      '<p>一瞥在页面里打开<strong>一个浮动面板</strong>，把正文交给模型。</p><script>var x = "浮动面板";</script>',
    );
    const before = doc.body.innerHTML;
    const { registry, api } = fakeHighlights();

    expect(locateQuote(doc, '打开 一个浮动面板', api)).toBe(true);

    expect(registry.get(QUOTE_HIGHLIGHT)?.toString()).toBe('打开一个浮动面板');
    expect(doc.body.innerHTML).toBe(before);
  });

  it('tolerates whitespace the model wrote differently', () => {
    const doc = pageWith('<p>The panel   runs in an\n extension frame.</p>');
    const { registry, api } = fakeHighlights();

    expect(locateQuote(doc, 'panel runs in an extension', api)).toBe(true);
    expect(registry.get(QUOTE_HIGHLIGHT)?.toString()).toBe('panel   runs in an\n extension');
  });

  it('reports a passage the page does not have, and clears the previous highlight', () => {
    const doc = pageWith('<p>一瞥是一个浏览器扩展。</p>');
    const { registry, api } = fakeHighlights();
    locateQuote(doc, '浏览器扩展', api);

    expect(locateQuote(doc, '一个网站', api)).toBe(false);
    expect(registry.has(QUOTE_HIGHLIGHT)).toBe(false);
  });

  it('takes the highlight off when asked, as the panel closes (#24)', () => {
    const doc = pageWith('<p>一瞥是一个浏览器扩展。</p>');
    const { registry, api } = fakeHighlights();
    locateQuote(doc, '浏览器扩展', api);

    clearQuoteHighlight(api);

    expect(registry.has(QUOTE_HIGHLIGHT)).toBe(false);
  });

  it('scrolls the passage into view', () => {
    const doc = pageWith('<p>前文</p><p id="target">要找的这一句</p>');
    const scroll = vi.fn();
    (doc.getElementById('target') as HTMLElement).scrollIntoView = scroll;

    locateQuote(doc, '要找的这一句', fakeHighlights().api);

    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
  });

  it('goes on to a place with footnote marks when the one without is hidden (#87)', () => {
    const doc = pageWith('<nav>铁塔高330米</nav><p>铁塔<sup>[1]</sup>高330米。</p>');
    // jsdom lays nothing out: say that nothing in the closed menu is drawn.
    Range.prototype.getClientRects = function () {
      const hidden = this.startContainer.parentElement?.closest('nav') != null;
      return (hidden ? [] : [new DOMRect(0, 0, 100, 20)]) as unknown as DOMRectList;
    };
    onTestFinished(() => void Reflect.deleteProperty(Range.prototype, 'getClientRects'));
    const { registry, api } = fakeHighlights();

    expect(locateQuote(doc, '铁塔高330米', api)).toBe(true);
    expect(registry.get(QUOTE_HIGHLIGHT)?.toString()).toBe('铁塔[1]高330米');
  });

  it('skips scripts, form fields and our own host', () => {
    const doc = pageWith(
      '<script>var a = "隐藏的话"</script><textarea>隐藏的话</textarea><yipie-panel-0a1b2c3d>隐藏的话</yipie-panel-0a1b2c3d>',
    );
    expect(locateQuote(doc, '隐藏的话', fakeHighlights().api)).toBe(false);
  });

  it('finds a passage in an open shadow root, slotted text included, as extraction reads it (#24)', () => {
    const doc = pageWith('<div id="host"><span>插进来的话</span></div><p>外面</p>');
    const host = doc.getElementById('host') as HTMLElement;
    host.attachShadow({ mode: 'open' }).innerHTML = '<p>组件里的正文</p><slot></slot>';
    const { registry, api } = fakeHighlights();

    expect(locateQuote(doc, '组件里的正文', api)).toBe(true);
    expect(registry.get(QUOTE_HIGHLIGHT)?.toString()).toBe('组件里的正文');
    expect(locateQuote(doc, '插进来的话', api)).toBe(true);
  });

  it('finds a passage in a same-origin frame (#24)', () => {
    const doc = document;
    doc.body.innerHTML = '<p>外面</p><iframe></iframe>';
    const frame = doc.querySelector('iframe') as HTMLIFrameElement;
    const inner = frame.contentDocument as Document;
    inner.body.innerHTML = '<p>框架里的正文</p>';
    const scroll = vi.fn();
    (inner.querySelector('p') as HTMLElement).scrollIntoView = scroll;

    expect(locateQuote(doc, '框架里的正文', fakeHighlights().api)).toBe(true);
    expect(scroll).toHaveBeenCalled();
    doc.body.innerHTML = '';
  });

  it('still finds the passage where the browser has no highlight API', () => {
    expect(locateQuote(pageWith('<p>一句话</p>'), '一句话', null)).toBe(true);
  });
});
