import * as z from 'zod/mini';

/**
 * What the content script extracts from a page. It comes from the page's
 * renderer, so the background parses it with this schema before anything
 * else sees it. The bounds are a sanity check on that untrusted reply; the
 * content script stops at the same length (platform/extract), and the panel
 * cuts the text to the model's budget.
 */
export const PageContext = z.strictObject({
  title: z.string().check(z.maxLength(2_000)),
  url: z.string().check(z.maxLength(8_000)),
  /** The document's language tag, or empty when the page declares none. */
  lang: z.string().check(z.maxLength(100)),
  text: z.string().check(z.maxLength(200_000)),
  /**
   * The text selected when the panel was opened, for `{{selection}}` and
   * selection summaries (docs/development-plan.md §4.6); empty when none.
   */
  selection: z.string().check(z.maxLength(200_000)),
  /** The text was cut short (see `MAX_PAGE_TEXT_LENGTH` in platform/extract). */
  truncated: z.boolean(),
  /** So was the selection, at the same length. */
  selectionTruncated: z.boolean(),
});
export type PageContext = z.infer<typeof PageContext>;
