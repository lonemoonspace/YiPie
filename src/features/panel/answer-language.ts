import type { ResolvedLanguage } from '@/domain/answer-language';
import { locale, t } from '@/domain/i18n';

/**
 * The name of the language to answer in, as `{{language}}` puts it into the
 * prompt: in the interface's language, which the built-in prompt is written in.
 */
export function answerLanguageName(language: ResolvedLanguage): string {
  switch (language.kind) {
    case 'interface':
      return t('prompt.answerLanguage');
    case 'named':
      return t(`language.${language.language}`);
    case 'tag':
      return displayName(language.tag) ?? t('prompt.answerLanguage');
  }
}

/**
 * The browser's own name for the language, or null when it has none. Every
 * word of it comes from the browser (#47): without `fallback: 'none'`, a
 * language, script or region it does not know would come back as the page
 * wrote it, and go into the system prompt. A tag whose script or region is
 * unknown is named by its language alone.
 */
function displayName(tag: string): string | null {
  try {
    const names = new Intl.DisplayNames([locale()], { type: 'language', fallback: 'none' });
    return names.of(tag) ?? names.of(new Intl.Locale(tag).language) ?? null;
  } catch {
    // Not a tag the browser knows.
    return null;
  }
}
