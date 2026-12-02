import type { AnswerLanguage } from '@/contract/general-settings';

/** A language the settings name, as the interface writes its name. */
export type NamedLanguage = Exclude<AnswerLanguage, 'interface' | 'page'>;

/**
 * Which language answers are written in, before it is put into words: the
 * interface's, one the settings name, or the page's own language tag. A
 * page that declares no usable language falls back to the interface's.
 */
export type ResolvedLanguage =
  { kind: 'interface' } | { kind: 'named'; language: NamedLanguage } | { kind: 'tag'; tag: string };

/** A BCP 47 tag as a page would write it: letters, digits and hyphens. */
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

export function resolveAnswerLanguage(setting: AnswerLanguage, pageLang: string): ResolvedLanguage {
  if (setting === 'interface') return { kind: 'interface' };
  if (setting !== 'page') return { kind: 'named', language: setting };
  const tag = pageLang.trim().replace(/_/g, '-');
  const base = LANGUAGE_TAG.test(tag) ? baseLanguage(tag) : null;
  return base === null ? { kind: 'interface' } : { kind: 'tag', tag: base };
}

/**
 * The language, script and region of a tag, and nothing else (#47). Variants,
 * extensions and private-use parts are free text the page wrote: the browser
 * echoes a variant it does not know into the language's name
 * (`en-01ignore-02all` → "English (01IGNORE_02ALL)"), and the name goes into
 * the system prompt, outside `<page>`. Null for a tag the browser rejects.
 */
function baseLanguage(tag: string): string | null {
  try {
    const { language, script, region } = new Intl.Locale(tag);
    return [language, script, region].filter((part) => part !== undefined).join('-');
  } catch {
    return null;
  }
}
