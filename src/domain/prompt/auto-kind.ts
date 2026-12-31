import { AUTO_KINDS, AUTO_KINDS_EN } from './default-prompt';

/**
 * The kind of page the 「自动」 prompt names on the first line of its answer
 * (`类型：教程`, `Kind: Tutorial`), which the panel shows as a label and
 * leaves out of the answer. It is read from the text every time, so a saved
 * or restored conversation needs nothing more than its answers.
 *
 * Only a first line that is exactly such a line counts, with one of the
 * known kinds, so an answer of another prompt is left as it is. While the
 * answer streams in, a first line that could still become one is held back
 * rather than flash on screen.
 */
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

const LINE = /^[ \t]*(?:类型|Kind)[ \t]*[:：][ \t]*(?:\*\*)?([^\n*]+?)(?:\*\*)?[ \t]*$/i;

export function answerKind(answer: string, streaming = false): AnswerKind {
  const end = answer.indexOf('\n');
  const first = end === -1 ? answer : answer.slice(0, end);
  if (end === -1 && streaming && couldBeKindLine(first)) return { kind: null, text: '' };
  const match = LINE.exec(first);
  const kind = kindNamed(match?.[1]?.trim() ?? '');
  if (kind === null) return { kind: null, text: answer };
  return { kind, text: end === -1 ? '' : answer.slice(end + 1).replace(/^\s*\n/, '') };
}

/** Whether `line`, still being written, may turn out to be a kind line. */
function couldBeKindLine(line: string): boolean {
  const start = line.trimStart();
  if (start === '') return true;
  return ['类型', 'kind'].some((word) => {
    const head = start.slice(0, word.length).toLowerCase();
    return (
      word.startsWith(head) &&
      (start.length <= word.length || /^[ \t]*[:：]/.test(start.slice(word.length)))
    );
  });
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
