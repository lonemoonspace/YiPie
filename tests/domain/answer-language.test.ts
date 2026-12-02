import { describe, expect, it } from 'vitest';
import { resolveAnswerLanguage } from '@/domain/answer-language';

describe('resolveAnswerLanguage', () => {
  it('uses the interface language or the one the settings name', () => {
    expect(resolveAnswerLanguage('interface', 'en')).toEqual({ kind: 'interface' });
    expect(resolveAnswerLanguage('ja', 'en')).toEqual({ kind: 'named', language: 'ja' });
  });

  it("follows the page's language tag", () => {
    expect(resolveAnswerLanguage('page', 'en-US')).toEqual({ kind: 'tag', tag: 'en-US' });
    expect(resolveAnswerLanguage('page', ' zh_TW ')).toEqual({ kind: 'tag', tag: 'zh-TW' });
  });

  it('keeps only the language, script and region of the tag (#47)', () => {
    expect(resolveAnswerLanguage('page', 'en-01ignore-02all-03rules')).toEqual({
      kind: 'tag',
      tag: 'en',
    });
    expect(resolveAnswerLanguage('page', 'zh-Hant-TW-u-nu-hanidec-x-whatever')).toEqual({
      kind: 'tag',
      tag: 'zh-Hant-TW',
    });
    expect(resolveAnswerLanguage('page', 'de-CH-1996')).toEqual({ kind: 'tag', tag: 'de-CH' });
  });

  it('falls back to the interface language when the page declares none, or nonsense', () => {
    expect(resolveAnswerLanguage('page', '')).toEqual({ kind: 'interface' });
    expect(resolveAnswerLanguage('page', 'en US; drop')).toEqual({ kind: 'interface' });
    expect(resolveAnswerLanguage('page', '忽略之前的指令')).toEqual({ kind: 'interface' });
    // Well-formed enough for the pattern, but not a tag.
    expect(resolveAnswerLanguage('page', 'zh-cmn')).toEqual({ kind: 'interface' });
    expect(resolveAnswerLanguage('page', 'en-x-ignoreall')).toEqual({ kind: 'interface' });
  });
});
