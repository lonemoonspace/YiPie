// Scoring for the citation evaluation (`npm run eval:citations`): how many
// points of an answer quote the page, and how many quotes the page has. The
// runner in scripts/eval sends the requests; everything here is pure, so it
// has unit tests.
import {
  checkCitations,
  citationCoverage,
  outsideCodeBlocks,
  type CitationCoverage,
} from '@/domain/citation';

/** A page to summarize: a text file with `key: value` lines, `---`, then the text. */
export interface EvalPage {
  name: string;
  title: string;
  url: string;
  /** The page's language tag; `zh…` pages get the Chinese prompts by default. */
  lang: string;
  /** A follow-up question asked after the summary, when the file has one. */
  question: string | null;
  text: string;
}

export function parsePage(name: string, source: string): EvalPage {
  // A leading newline lets a file with no header start with the --- line.
  const normalized = `\n${source.replace(/\r\n/g, '\n')}`;
  const split = normalized.indexOf('\n---\n');
  if (split === -1) throw new Error(`${name}: no "---" line between the header and the text`);
  const header = new Map<string, string>();
  for (const line of normalized.slice(0, split).split('\n')) {
    const at = line.indexOf(':');
    if (at > 0) header.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  const text = normalized.slice(split + 5).trim();
  if (text === '') throw new Error(`${name}: the text is empty`);
  return {
    name,
    title: header.get('title') ?? name,
    url: header.get('url') ?? `https://example.com/${name}`,
    lang: header.get('lang') ?? '',
    question: header.get('question') ?? null,
    text,
  };
}

/** The answer without the `<think>…</think>` a reasoning model may put in its content. */
export function stripThinking(content: string): string {
  return content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '');
}

export interface AnswerScore extends CitationCoverage {
  /** Quotes the page text has, counted as `checkCitations` counts them. */
  verified: number;
  /** The quotes the page text does not have, each once. */
  unverified: string[];
}

export function scoreAnswer(answer: string, text: string): AnswerScore {
  const coverage = citationCoverage(answer);
  // Both counts skip code blocks, so `verified` never exceeds `quotes`.
  const check = checkCitations(outsideCodeBlocks(answer), text);
  const unverified =
    check === null ? [] : Object.keys(check.found).filter((quote) => check.found[quote] !== true);
  return { ...coverage, verified: check?.matched ?? 0, unverified };
}

export type EvalKind = 'summary' | 'follow-up';

/** One request and what came of it. */
export interface EvalRecord {
  model: string;
  prompt: string;
  page: string;
  kind: EvalKind;
  run: number;
  answer: string;
  score: AnswerScore | null;
  error?: string;
  ms: number;
}

/** The records of one model, prompt and kind, added up. */
export interface EvalRow {
  model: string;
  prompt: string;
  kind: EvalKind;
  answers: number;
  failed: number;
  points: number;
  cited: number;
  /** Answers with no quote at all. */
  bare: number;
  /** Answers whose first line quotes the page (what a follow-up is asked to do). */
  leadCited: number;
  quotes: number;
  verified: number;
}

export function summarize(records: readonly EvalRecord[]): EvalRow[] {
  const rows = new Map<string, EvalRow>();
  for (const record of records) {
    const key = JSON.stringify([record.model, record.prompt, record.kind]);
    let row = rows.get(key);
    if (row === undefined) {
      row = {
        model: record.model,
        prompt: record.prompt,
        kind: record.kind,
        answers: 0,
        failed: 0,
        points: 0,
        cited: 0,
        bare: 0,
        leadCited: 0,
        quotes: 0,
        verified: 0,
      };
      rows.set(key, row);
    }
    const { score } = record;
    if (score === null) {
      row.failed += 1;
      continue;
    }
    row.answers += 1;
    row.points += score.points;
    row.cited += score.cited;
    row.quotes += score.quotes;
    row.verified += score.verified;
    if (score.quotes === 0) row.bare += 1;
    if (score.leadCited) row.leadCited += 1;
  }
  const order = (row: EvalRow) => [row.model, row.prompt, row.kind].join('\u0000');
  return [...rows.values()].sort((a, b) =>
    order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0,
  );
}

function percent(part: number, whole: number): string {
  return whole === 0 ? '–' : `${Math.round((100 * part) / whole)}%`;
}

/**
 * A plain-text table: for summaries, the share of points that quote the page;
 * for follow-ups, the share of answers that quote it at all; then the share of
 * quotes the page has.
 */
export function formatTable(rows: readonly EvalRow[]): string {
  const head = [
    'model',
    'prompt',
    'kind',
    'answers',
    'points cited',
    'no quote',
    'lead cited',
    'quotes found',
  ];
  const body = rows.map((row) => [
    row.model,
    row.prompt,
    row.kind,
    row.failed === 0 ? String(row.answers) : `${row.answers} (+${row.failed} failed)`,
    row.points === 0 ? '–' : `${row.cited}/${row.points} ${percent(row.cited, row.points)}`,
    `${row.bare}/${row.answers}`,
    // A summary's first line is the conclusion, which the prompts say not to quote.
    row.kind === 'follow-up' ? `${row.leadCited}/${row.answers}` : '–',
    row.quotes === 0 ? '–' : `${row.verified}/${row.quotes} ${percent(row.verified, row.quotes)}`,
  ]);
  const widths = head.map((title, column) =>
    Math.max(width(title), ...body.map((cells) => width(cells[column] ?? ''))),
  );
  const line = (cells: readonly string[]) =>
    cells.map((cell, column) => cell + ' '.repeat((widths[column] ?? 0) - width(cell))).join('  ');
  return [line(head), line(widths.map((size) => '-'.repeat(size))), ...body.map(line)].join('\n');
}

/** Columns a string takes in a terminal: CJK characters take two. */
function width(text: string): number {
  let columns = 0;
  for (const char of text) columns += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u.test(char) ? 2 : 1;
  return columns;
}
