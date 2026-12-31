// The kind of page the 「自动」 prompt (./auto-prompt) names on the first line
// of its answer (`类型：教程`, `Kind: Tutorial`), which the panel shows as a
// label and leaves out of the answer. It is read from the text every time, so
// a saved or restored conversation needs nothing more than its answers.
//
// This file holds only what the panel and the settings page need, so neither
// carries the text of any prompt.

/** The id of 「自动」, which the settings page leaves out. */
export const AUTO_PROMPT_ID = 'builtin-auto';

/** The kinds as 「自动」 names them, in each language, in the order of `PAGE_KINDS`. */
export const AUTO_KINDS = ['新闻', '教程', '论文', '评测', '观点', '问答', '通用'] as const;
export const AUTO_KINDS_EN = [
  'News',
  'Tutorial',
  'Paper',
  'Review',
  'Opinion',
  'Q&A',
  'General',
] as const;

export const PAGE_KINDS = [
  'news',
  'tutorial',
  'paper',
  'review',
  'opinion',
  'qa',
  'general',
] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export interface AnswerKind {
  /** The kind the answer names, in either language, or null when it names none. */
  kind: PageKind | null;
  /** The answer without that line, and the blank lines after it. */
  text: string;
}

const LABELS = ['类型', 'kind'];
const NAMES: readonly string[] = [...AUTO_KINDS, ...AUTO_KINDS_EN].map((name) =>
  name.toLowerCase(),
);

/**
 * Only a first line that is exactly such a line counts, with one of the known
 * kinds, so an answer of another prompt is left as it is. While the answer
 * streams in, a first line is held back only as long as it can still become
 * one (`类型：教`), so it does not flash on screen and vanish.
 */
export function answerKind(answer: string, streaming = false): AnswerKind {
  const end = answer.indexOf('\n');
  const first = end === -1 ? answer : answer.slice(0, end);
  if (end === -1 && streaming && couldBeKindLine(first)) return { kind: null, text: '' };
  const kind = kindNamed(nameIn(first) ?? '');
  if (kind === null) return { kind: null, text: answer };
  return { kind, text: end === -1 ? '' : answer.slice(end + 1).replace(/^\s*\n/, '') };
}

/** What follows `类型：` or `Kind:` on `line`, without spaces and bold marks; null for another line. */
function nameIn(line: string): string | null {
  const match = /^[ \t]*(类型|kind)[ \t]*[:：]([^\n]*)$/i.exec(line);
  if (match === null) return null;
  return (match[2] ?? '').replace(/\*\*/g, '').trim();
}

/** The kind with this name in the prompt of either language (the lists share an order). */
function kindNamed(name: string): PageKind | null {
  const lower = name.toLowerCase();
  for (const names of [AUTO_KINDS, AUTO_KINDS_EN] as const) {
    const at = names.findIndex((known) => known.toLowerCase() === lower);
    if (at !== -1) return PAGE_KINDS[at] ?? null;
  }
  return null;
}

/** Whether `line`, still being written, may turn out to be a kind line. */
function couldBeKindLine(line: string): boolean {
  const start = line.trimStart().toLowerCase();
  // Still writing the label: `类`, `Kin`.
  if (LABELS.some((label) => label.startsWith(start))) return true;
  const rest = /^(类型|kind)[ \t]*(?:[:：](.*))?$/.exec(start);
  if (rest === null) return false;
  // The label and maybe spaces, no colon yet.
  if (rest[2] === undefined) return true;
  // After the colon: a known kind or the start of one, maybe in bold.
  const name = rest[2].replace(/\*/g, '').trim();
  return NAMES.some((known) => known.startsWith(name));
}
