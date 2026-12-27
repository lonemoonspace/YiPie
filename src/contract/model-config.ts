import * as z from 'zod/mini';
import type { StorageKey } from './storage';

export const MODEL_CONFIGS_KEY = 'local:model-configs' satisfies StorageKey;
export const MODEL_CONFIGS_VERSION = 1;

/** Only http(s) endpoints; `normalizeBaseURL` in domain/url tidies input first. */
export const BaseURL = z.url({ protocol: /^https?$/ });

/**
 * Extra request headers. Values must be strings: `fetch` would turn anything
 * else into text the user never wrote.
 */
export const HeaderMap = z.record(z.string(), z.string());

/**
 * Request headers browsers do not let a page or an extension set: the Fetch
 * standard's forbidden request-header names (`Cookie`, `Host`, `Origin`…) and
 * every `Proxy-` or `Sec-` name. `fetch` drops them without a word.
 */
const FORBIDDEN_HEADER_NAMES = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

export function isForbiddenHeaderName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    FORBIDDEN_HEADER_NAMES.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-')
  );
}

/**
 * Headers as the settings page submits them. A forbidden name is refused
 * rather than saved as if it would be sent. Stored data is read with the
 * plain `HeaderMap`: such a header there is harmless, the browser drops it.
 */
const HeaderMapInput = HeaderMap.check(
  z.superRefine((headers, context) => {
    for (const name of Object.keys(headers)) {
      if (isForbiddenHeaderName(name)) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: `Browsers do not let extensions set the ${name} header.`,
        });
      }
    }
  }),
);

/**
 * JSON merged into the request body, for parameters some services need
 * (`temperature`, `max_tokens`…). It cannot override `model`, `messages` or
 * `stream` (see domain/llm/request).
 */
export const ExtraBody = z.record(z.string(), z.unknown());

/** Body fields the protocol needs; `extraBody` cannot override them. */
export const RESERVED_BODY_KEYS: readonly string[] = ['model', 'messages', 'stream'];

/**
 * Extra body fields as the settings page submits them: a reserved field is
 * refused rather than saved as if it would be sent. Stored data is read with
 * the plain `ExtraBody`; the request leaves such a field out.
 */
const ExtraBodyInput = ExtraBody.check(
  z.superRefine((body, context) => {
    for (const key of Object.keys(body)) {
      if (RESERVED_BODY_KEYS.includes(key)) {
        context.addIssue({
          code: 'custom',
          path: [key],
          message: `The request sets ${key} itself; extra body fields cannot replace it.`,
        });
      }
    }
  }),
);

/** Tokens the model accepts, or null when the user did not say. */
const ContextWindow = z.nullable(z.int().check(z.positive()));

/**
 * One OpenAI-compatible endpoint (D1): base URL, key and model name, plus the
 * three places services differ. Stored as `{ version, data: ModelConfig[] }`:
 * a list from the start, though phase 1 edits a single entry
 * (docs/development-plan.md §4.2).
 *
 * As with every stored shape, each field has a default and unknown fields pass
 * through, so adding a field needs no version bump.
 */
export const ModelConfig = z.looseObject({
  id: z.string().check(z.minLength(1)),
  /** Shown in the UI; empty means "use the model name". */
  name: z._default(z.string(), ''),
  baseURL: BaseURL,
  /** Empty for servers that take no key, such as a local Ollama. */
  apiKey: z._default(z.string(), ''),
  model: z.string().check(z.minLength(1)),
  /**
   * Other model names of the same service, offered in the panel's model menu
   * next to `model`; picking one there makes it `model`. Empty: the menu
   * offers this configuration by its name alone, as before.
   */
  menuModels: z._default(z.array(z.string()), []),
  headers: z._default(HeaderMap, {}),
  extraBody: z._default(ExtraBody, {}),
  /** Used only for budgeting; never sent. */
  contextWindow: z._default(ContextWindow, null),
  /** Ask for `usage` in the stream (`stream_options.include_usage`). */
  streamUsage: z._default(z.boolean(), true),
});
export type ModelConfig = z.infer<typeof ModelConfig>;

export const ModelConfigList = z.array(ModelConfig);
export type ModelConfigList = z.infer<typeof ModelConfigList>;

/** Most names one configuration's menu may hold. */
export const MAX_MENU_MODELS = 50;

/** A model name as the settings page submits it: tidied, never empty. */
const ModelName = z.string().check(z.trim(), z.minLength(1));

/** `menuModels` as the settings page submits it: names, each once, none empty. */
const MenuModels = z.array(ModelName).check(
  z.maxLength(MAX_MENU_MODELS),
  z.refine((names) => new Set(names).size === names.length, 'Each model name only once.'),
);

/** What the settings page submits to create a configuration; the id is assigned on save. */
export const ModelConfigDraft = z.strictObject({
  name: z._default(z.string(), ''),
  baseURL: BaseURL,
  apiKey: z._default(z.string(), ''),
  model: ModelName,
  menuModels: z._default(MenuModels, []),
  headers: z._default(HeaderMapInput, {}),
  extraBody: z._default(ExtraBodyInput, {}),
  contextWindow: z._default(ContextWindow, null),
  streamUsage: z._default(z.boolean(), true),
});
export type ModelConfigDraft = z.input<typeof ModelConfigDraft>;

/**
 * Changes to one configuration. Every field is optional and carries no
 * default, for the reason given on `GeneralSettingsPatch`.
 */
export const ModelConfigPatch = z.strictObject({
  name: z.optional(z.string()),
  baseURL: z.optional(BaseURL),
  apiKey: z.optional(z.string()),
  model: z.optional(ModelName),
  menuModels: z.optional(MenuModels),
  headers: z.optional(HeaderMapInput),
  extraBody: z.optional(ExtraBodyInput),
  contextWindow: z.optional(ContextWindow),
  streamUsage: z.optional(z.boolean()),
});
export type ModelConfigPatch = z.infer<typeof ModelConfigPatch>;

/** The name to show for a configuration. */
export function displayName(config: Pick<ModelConfig, 'name' | 'model'>): string {
  return config.name.trim() || config.model;
}

/**
 * The model names the panel's menu offers for a configuration: `menuModels`,
 * with `model` first when the list does not have it. A pick in the panel
 * keeps this whole list (see `pickMenuModel`), so nothing on it disappears.
 */
export function menuModelNames(config: Pick<ModelConfig, 'model' | 'menuModels'>): string[] {
  const names = config.menuModels.filter((name) => name.trim() !== '');
  return [...new Set(names.includes(config.model) ? names : [config.model, ...names])];
}

/**
 * The menu's list once the model name changed from `previous` to `model`:
 * the old name gives its place to the new one, so a rename does not leave
 * the old name behind. A list that already has the new name, or never had
 * the old one, stays as it is.
 */
export function renamedMenuModels(menuModels: string[], previous: string, model: string): string[] {
  if (model === previous || !menuModels.includes(previous) || menuModels.includes(model)) {
    return menuModels;
  }
  return menuModels.map((name) => (name === previous ? model : name));
}
