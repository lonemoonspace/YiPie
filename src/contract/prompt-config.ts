import * as z from 'zod/mini';
import type { StorageKey } from './storage';

export const PROMPT_CONFIGS_KEY = 'local:prompt-configs' satisfies StorageKey;
export const PROMPT_CONFIGS_VERSION = 1;

/**
 * A prompt: a system template and a user template, filled with the page's
 * variables by domain/prompt/render (docs/development-plan.md §4.3). Stored as
 * `{ version, data: PromptConfig[] }`. Like every stored shape, each field has
 * a default and unknown fields pass through.
 */
export const PromptConfig = z.looseObject({
  id: z.string().check(z.minLength(1)),
  name: z._default(z.string(), ''),
  /** May be empty: then no system message is sent. */
  system: z._default(z.string(), ''),
  /** Carries the page, usually through `{{content}}`. */
  user: z._default(z.string(), ''),
});
export type PromptConfig = z.infer<typeof PromptConfig>;

const Name = z.string().check(z.trim(), z.minLength(1), z.maxLength(200));
const Template = z.string().check(z.maxLength(100_000));
/** Whitespace in a template is the user's to keep, so it is checked, not trimmed. */
const UserTemplate = Template.check(
  z.refine((text) => text.trim() !== '', 'The user template is empty.'),
);

/** What the settings page submits to create a prompt; the id is assigned on save. */
export const PromptConfigDraft = z.strictObject({
  name: Name,
  system: z._default(Template, ''),
  user: UserTemplate,
});
export type PromptConfigDraft = z.input<typeof PromptConfigDraft>;

/** Changes to one prompt: only the fields it names, no defaults (see `GeneralSettingsPatch`). */
export const PromptConfigPatch = z.strictObject({
  name: z.optional(Name),
  system: z.optional(Template),
  user: z.optional(UserTemplate),
});
export type PromptConfigPatch = z.infer<typeof PromptConfigPatch>;
