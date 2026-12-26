import type { Locale } from '@/contract/rpc-wire';

/**
 * Quotes of the page in model output (docs/development-plan.md §4.6). The
 * built-in prompt asks the model to back a point with a passage copied from
 * the page, written `[[passage]]`; the panel shows each as a marker that
 * finds the passage in the page.
 */

/**
 * Longest passage taken as a quote; anything longer stays plain text. A part
 * in brackets counts as one character.
 */
export const MAX_QUOTE_LENGTH = 500;

/**
 * `[[passage]]` on one line. The passage may have short parts in brackets of
 * its own, one level deep: footnote marks such as `[1]`, an editor's note (#87).
 */
export const CITATION = new RegExp(
  String.raw`\[\[((?:[^\[\]\n]|\[[^\[\]\n]{0,40}\]){1,${MAX_QUOTE_LENGTH}})\]\]`,
);

const CITATIONS = new RegExp(CITATION.source, 'g');

/**
 * The text with each quote written as a plain quotation, for copying: 「passage」
 * in Chinese, “passage” in English.
 */
export function plainCitations(text: string, locale: Locale = 'zh-Hans'): string {
  const [open, close] = locale === 'en' ? ['“', '”'] : ['「', '」'];
  return text.replace(CITATIONS, (_, passage: string) => `${open}${passage.trim()}${close}`);
}

/** Where a match starts or ends: an offset into one of the chunks searched. */
export interface TextPoint {
  chunk: number;
  offset: number;
}

export interface QuoteMatch {
  start: TextPoint;
  /** Just past the last character. */
  end: TextPoint;
}

/** Ellipses a model writes where it left part of a passage out. */
const ELLIPSIS = /…+|\.{3,}|。{3,}/;

/**
 * Where `quote` occurs in the text made of `chunks` (the text nodes of a
 * page, in order), at most `limit` places. Matching forgives what copying
 * changes: whitespace (including where an element boundary falls), letter
 * case, full-width forms (NFKC), and which quotation mark, dash or middle dot
 * is written (`LOOKALIKES`). A quote whose middle the model left out with an
 * ellipsis matches from its first part to its last, in order and close
 * together. Quotation marks around the whole quote and footnote marks may be
 * on one side only: such places come after those that have the quote as it is
 * written.
 */
export function findQuote(chunks: readonly string[], quote: string, limit = 20): QuoteMatch[] {
  return searchIn(chunks)(quote, limit);
}

/** Every quote of the page in `answer`, trimmed, in order, each once. */
export function quotesOf(answer: string): string[] {
  const quotes = new Set<string>();
  for (const [, passage = ''] of answer.matchAll(CITATIONS)) {
    const trimmed = passage.trim();
    if (trimmed !== '') quotes.add(trimmed);
  }
  return [...quotes];
}

/** What checking an answer's quotes against the page text found. */
export interface CitationCheck {
  /**
   * Each quote (trimmed, as `quotesOf` gives it) and whether the text has
   * it. Without a prototype: a quote may be any text, `__proto__` included.
   */
  found: Record<string, boolean>;
  /**
   * How many quotes the answer makes, and how many of them the text has,
   * counted as the panel numbers them: a quote made twice counts twice.
   */
  total: number;
  matched: number;
}

/**
 * Checks each quote in `answer` against `text`, the page text the panel read
 * (docs/development-plan.md §4.6): a quote the text lacks is one the model
 * may have made up, or one the page has changed since. Matching forgives
 * what `findQuote` forgives. Null when the answer quotes nothing. The text
 * is normalized once for all the quotes.
 */
export function checkCitations(answer: string, text: string): CitationCheck | null {
  const quotes = quotesOf(answer);
  if (quotes.length === 0) return null;
  const search = searchIn([text]);
  const found = Object.create(null) as Record<string, boolean>;
  for (const quote of quotes) found[quote] = search(quote, 1).length > 0;
  let total = 0;
  let matched = 0;
  for (const [, passage = ''] of answer.matchAll(CITATIONS)) {
    const quote = passage.trim();
    if (quote === '') continue;
    total += 1;
    if (found[quote] === true) matched += 1;
  }
  return { found, total, matched };
}

/** How much of an answer is backed by quotes of the page. */
export interface CitationCoverage {
  /** List items (`- `, `* `, `+ `, `1. `) outside code blocks. */
  points: number;
  /** Of those, the ones that carry at least one quote. */
  cited: number;
  /** Whether the first line, the `> ` conclusion or answer, carries a quote. */
  leadCited: boolean;
  /** Quotes outside code blocks, a quote made twice counting twice. */
  quotes: number;
}

const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,3}[.)])\s+\S/;
const FENCE = /^\s{0,3}(?:```|~~~)/;

/**
 * Counts the points of `answer` and how many quote the page
 * (docs/development-plan.md §4.6): the built-in prompts ask for a quote at
 * the end of every point, and this measures how far a model follows that.
 */
export function citationCoverage(answer: string): CitationCoverage {
  let points = 0;
  let cited = 0;
  let quotes = 0;
  let lead: boolean | null = null;
  for (const line of outsideCodeBlocks(answer).split('\n')) {
    const count = countQuotes(line);
    quotes += count;
    if (lead === null && line.trim() !== '') lead = count > 0;
    if (!LIST_ITEM.test(line)) continue;
    points += 1;
    if (count > 0) cited += 1;
  }
  return { points, cited, leadCited: lead === true, quotes };
}

/**
 * `answer` without its fenced code blocks, the fence lines included. A
 * heuristic for measuring, not the renderer's parse: a fence is a line that
 * starts with up to three spaces and ``` or ~~~, and any such line opens or
 * closes one, whatever its length or marks; code indented by four spaces is
 * kept.
 */
export function outsideCodeBlocks(answer: string): string {
  const kept: string[] = [];
  let inFence = false;
  for (const line of answer.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    else if (!inFence) kept.push(line);
  }
  return kept.join('\n');
}

/** Quotes in `line` that are not blank. */
function countQuotes(line: string): number {
  let count = 0;
  for (const [, passage = ''] of line.matchAll(CITATIONS)) if (passage.trim() !== '') count += 1;
  return count;
}

/**
 * Quotation marks a model may wrap a passage in although the prompt says not
 * to: 「…」, 『…』, “…”, ‘…’ and "…". Book-title marks 《…》 are left alone,
 * since pages write them too, and so is '…', which is as often an apostrophe.
 */
const WRAPPED = /^(?:「([^]*)」|『([^]*)』|“([^]*)”|‘([^]*)’|"([^]*)")$/u;

/**
 * Shortest passage, in characters other than whitespace, worth matching
 * without its quotation or footnote marks: a word or two would be found
 * almost anywhere, and marked as found or shown in the wrong place.
 */
const MIN_BARE = 4;

/** The passage inside the quotation marks a model wrapped it in, or null when it is not wrapped. */
export function unwrapQuote(quote: string): string | null {
  const match = WRAPPED.exec(quote.trim());
  if (match === null) return null;
  const inner =
    match
      .slice(1)
      .find((part) => part !== undefined)
      ?.trim() ?? '';
  return [...inner.replace(/\s+/gu, '')].length < MIN_BARE ? null : inner;
}

/**
 * Footnote marks in normalized text: `[1]`, `[2-4]`, `[a]`, `[note1]`, `[注1]`.
 * Four digits are a year or a document number, which belongs to the text.
 */
const FOOTNOTE_MARKS = /\[(?:\p{L}{0,4}\.?\d{1,3}(?:[-,、]\d{1,3})*|\p{L})\]/gu;

/**
 * Looks quotes up in the text made of `chunks`, normalized once for all of
 * them. A quote is looked up as it is written, then without the quotation
 * marks around it, then without footnote marks on either side: a model that
 * copies a sentence of an encyclopedia often leaves them out (#87). Each step
 * adds the places the ones before it lack, because the closest match may be in
 * a part of the page that is not shown.
 */
function searchIn(chunks: readonly string[]): (quote: string, limit: number) => QuoteMatch[] {
  const { text, point } = normalizeChunks(chunks);
  const whole: Haystack = { text, origin: (index) => index };
  /** Made for the first quote that needs it. */
  let bare: Haystack | null = null;
  return (quote, limit) => {
    const inner = unwrapQuote(quote);
    const passages = inner === null ? [quote] : [quote, inner];
    const found: Span[] = [];
    const look = (haystack: Haystack, passage: string) => {
      found.push(...matchPassage(haystack, passage, limit - found.length, found));
    };
    for (const passage of passages) look(whole, passage);
    if (found.length < limit) {
      bare ??= withoutFootnotes(text);
      for (const passage of passages) {
        const words = normalize(passage).replace(FOOTNOTE_MARKS, '');
        if ([...words].length >= MIN_BARE) look(bare, words);
      }
    }
    return found.flatMap(({ start, end }) => {
      const first = point(start);
      const last = point(end - 1);
      if (first === null || last === null) return [];
      return {
        start: { chunk: first.chunk, offset: first.offset },
        end: { chunk: last.chunk, offset: last.offset + last.length },
      };
    });
  };
}

/** At most `limit` places of `quote` that share no text with a `known` one. */
function matchPassage(
  haystack: Haystack,
  quote: string,
  limit: number,
  known: readonly Span[],
): Span[] {
  const parts = quote
    .split(ELLIPSIS)
    .map((part) => normalize(part))
    .filter((part) => part !== '');
  const first = parts[0];
  if (first === undefined) return [];
  // A passage the model shortened spans at most a few times what it wrote.
  const reach = parts.length > 1 ? Math.max(4 * quote.length, 400) : 0;

  // Where each later part next occurs, from the cursor it was last looked up
  // with. A later start of the first part only moves every cursor forward, so
  // an occurrence at or past the new cursor is still the nearest one: each
  // stretch of text is searched once per part, not once per start (#52).
  const rest = parts.slice(1);
  const next = rest.map(() => -1);

  const matches: Span[] = [];
  let from = 0;
  search: while (matches.length < limit) {
    const start = haystack.text.indexOf(first, from);
    if (start === -1) break;
    from = start + 1;
    let end = start + first.length;
    if (rest.length > 0) {
      let cursor = end;
      for (const [index, part] of rest.entries()) {
        let at = next[index] ?? -1;
        if (at < cursor) {
          at = haystack.text.indexOf(part, cursor);
          // Absent from here on: no later start can find it either.
          if (at === -1) break search;
          next[index] = at;
        }
        if (at + part.length - start > reach) continue search;
        cursor = at + part.length;
      }
      end = cursor;
    }
    const span = { start: haystack.origin(start), end: haystack.origin(end - 1) + 1 };
    if (known.some((other) => other.start < span.end && span.start < other.end)) continue;
    matches.push(span);
  }
  return matches;
}

/** A stretch of the page's normalized text, up to just before `end`. */
interface Span {
  start: number;
  end: number;
}

/** The normalized text a quote is looked up in: the page's, or part of it. */
interface Haystack {
  text: string;
  /** Where the character at `index` is in the page's normalized text. */
  origin(index: number): number;
}

interface MappedPoint extends TextPoint {
  /** Length of the source character this normalized one came from. */
  length: number;
}

/**
 * Normalized text of every chunk, each character mapped back to its source.
 * A page can hold millions of characters and this runs in its renderer on
 * every click of a quote, so only where each chunk starts is kept; a
 * character is traced back to its source only for the few places that match.
 */
function normalizeChunks(chunks: readonly string[]): {
  text: string;
  /** Where the normalized character at `index` came from. */
  point: (index: number) => MappedPoint | null;
} {
  const fold = createFolder();
  let text = '';
  /** Where each chunk starts in the normalized text. */
  const starts: number[] = [];
  let length = 0;
  for (const chunk of chunks) {
    starts.push(length);
    // Characters that stay as they are go in as one slice of the chunk, so a
    // long text node costs a few strings rather than one per character (#24).
    let run = 0;
    for (let offset = 0; offset < chunk.length;) {
      if (keepsAscii(chunk.charCodeAt(offset))) {
        offset += 1;
        continue;
      }
      const char = charAt(chunk, offset);
      const mapped = fold(char);
      if (mapped !== char) {
        text += chunk.slice(run, offset) + mapped;
        length += offset - run + mapped.length;
        run = offset + char.length;
      }
      offset += char.length;
    }
    if (chunk.length > run) {
      text += chunk.slice(run);
      length += chunk.length - run;
    }
  }
  /**
   * Where the last trace stopped: the source character it found and where
   * that character starts in the normalized text. Matches come in order, so
   * the next trace in the same chunk usually picks up from here rather than
   * from the chunk's start, and a page that is one long text node is not
   * walked again for every match.
   */
  let cursor = { chunk: -1, offset: 0, at: 0 };
  return {
    text,
    point(index) {
      if (index < 0 || index >= length) return null;
      const holder = lastStart(starts, index);
      const chunk = chunks[holder] ?? '';
      let { offset, at } =
        cursor.chunk === holder && cursor.at <= index
          ? cursor
          : { offset: 0, at: starts[holder] ?? 0 };
      while (offset < chunk.length) {
        const char = charAt(chunk, offset);
        const next = at + fold(char).length;
        if (next > index) {
          cursor = { chunk: holder, offset, at };
          return { chunk: holder, offset, length: char.length };
        }
        at = next;
        offset += char.length;
      }
      return null;
    },
  };
}

/** The page's normalized text without its footnote marks. */
function withoutFootnotes(whole: string): Haystack {
  let text = '';
  /** Where each stretch between two marks starts: in this text, and in the whole one. */
  const starts: number[] = [];
  const origins: number[] = [];
  let from = 0;
  const keepUpTo = (end: number) => {
    starts.push(text.length);
    origins.push(from);
    text += whole.slice(from, end);
  };
  for (const mark of whole.matchAll(FOOTNOTE_MARKS)) {
    keepUpTo(mark.index);
    from = mark.index + mark[0].length;
  }
  keepUpTo(whole.length);
  return {
    text,
    origin(index) {
      const stretch = lastStart(starts, index);
      return index - (starts[stretch] ?? 0) + (origins[stretch] ?? 0);
    },
  };
}

/**
 * The last of `starts`, which only grow, at or before `index`: an empty piece
 * starts where the next one does, and is passed over.
 */
function lastStart(starts: readonly number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((starts[middle] ?? 0) <= index) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Text as matching sees it, character by character (`createFolder`). */
function normalize(source: string): string {
  const fold = createFolder();
  let text = '';
  for (let offset = 0; offset < source.length;) {
    const char = charAt(source, offset);
    text += fold(char);
    offset += char.length;
  }
  return text;
}

/** An ASCII character the folding leaves as it is: not a space, not `"`, not upper case. */
function keepsAscii(code: number): boolean {
  return (
    code < 0x80 &&
    code !== 0x20 &&
    code !== 0x22 &&
    !(code >= 0x09 && code <= 0x0d) &&
    !(code >= 0x41 && code <= 0x5a)
  );
}

/** The code point of `text` at `offset`: one UTF-16 unit, or a surrogate pair. */
function charAt(text: string, offset: number): string {
  const code = text.charCodeAt(offset);
  if (code >= 0xd800 && code <= 0xdbff && offset + 1 < text.length) {
    const next = text.charCodeAt(offset + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return text.slice(offset, offset + 2);
  }
  return text.charAt(offset);
}

/**
 * Characters a model often writes another way than the page does, though the
 * words are the same: each kind counts as one character (#86). None but the
 * invisible ones is dropped, since a minus sign or a range changes a number.
 */
const LOOKALIKES: readonly (readonly [RegExp, string])[] = [
  // Quotation marks of any script, single or double, and what stands in for
  // them: an accent, the modifier apostrophe, primes for feet and inches.
  [/[\p{Quotation_Mark}\u00b4\u02bc\u2032\u2033]/u, "'"],
  // The Japanese 〜 looks like ～; to Unicode it is a dash, which a reader would not take it for.
  [/\u301c/u, '~'],
  [/\p{Dash}/u, '-'],
  // Bullets and the middle dots of East Asian text: • ‧ ∙ ⋅ ・ ･
  [/[\u2022\u2027\u2219\u22c5\u30fb\uff65]/u, '·'],
  // Never seen: soft hyphens, zero-width characters, variation selectors.
  [/\p{Default_Ignorable_Code_Point}/u, ''],
];

/**
 * One character as matching sees it: whitespace dropped, `LOOKALIKES`, NFKC,
 * lower case. ASCII, most of any page, is folded by hand; anything else once
 * per distinct character.
 */
function createFolder(): (char: string) => string {
  const seen = new Map<string, string>();
  return (char) => {
    const code = char.charCodeAt(0);
    if (code < 0x80) {
      if (code === 0x20 || (code >= 0x09 && code <= 0x0d)) return '';
      if (code === 0x22) return "'";
      return code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 0x20) : char;
    }
    let mapped = seen.get(char);
    if (mapped === undefined) {
      const alike = LOOKALIKES.find(([kind]) => kind.test(char));
      mapped = alike?.[1] ?? char.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
      seen.set(char, mapped);
    }
    return mapped;
  };
}
