import { describe, expect, it } from 'vitest';
import { answerKind } from '@/domain/prompt/auto-kind';

describe('answerKind', () => {
  it('takes the kind line off the answer, with the blank line after it', () => {
    expect(answerKind('类型：教程\n\n> 结论\n\n- **a**：b [[c]]')).toEqual({
      kind: 'tutorial',
      text: '> 结论\n\n- **a**：b [[c]]',
    });
    expect(answerKind('类型：新闻\n> 结论')).toEqual({ kind: 'news', text: '> 结论' });
  });

  it('reads the kind in either language, whatever the interface language', () => {
    expect(answerKind('Kind: Paper\n> x').kind).toBe('paper');
    expect(answerKind('kind: q&a\n> x').kind).toBe('qa');
    expect(answerKind('类型：评测\n> x').kind).toBe('review');
    expect(answerKind('Kind: Opinion\n> x').kind).toBe('opinion');
    expect(answerKind('类型: 通用\n> x').kind).toBe('general');
  });

  it('allows the spacing and bold models add', () => {
    expect(answerKind('  类型： **论文**  \n> x')).toEqual({ kind: 'paper', text: '> x' });
    expect(answerKind('Kind:News\n> x').kind).toBe('news');
  });

  it('leaves any other answer as it is', () => {
    for (const answer of [
      '> 结论\n\n- 要点',
      '类型：小说\n> x',
      '类型：教程很长的一句话，不是类型行',
      'Kindness matters\n> x',
      '> 类型：教程',
      '',
    ]) {
      expect(answerKind(answer)).toEqual({ kind: null, text: answer });
    }
  });

  it('is read only from the first line', () => {
    expect(answerKind('> 结论\n类型：教程')).toEqual({ kind: null, text: '> 结论\n类型：教程' });
  });

  it('holds back a first line that may still become the kind line while streaming', () => {
    for (const partial of ['', '类', '类型', '类型：', '类型：教', 'Ki', 'Kind:', 'Kind: Tut']) {
      expect(answerKind(partial, true)).toEqual({ kind: null, text: '' });
    }
    expect(answerKind('类型：教程\n', true)).toEqual({ kind: 'tutorial', text: '' });
    expect(answerKind('> 结论还没写完', true)).toEqual({ kind: null, text: '> 结论还没写完' });
    expect(answerKind('Kindness', true)).toEqual({ kind: null, text: 'Kindness' });
    expect(answerKind('类型： **教', true)).toEqual({ kind: null, text: '' });
    expect(answerKind('Kind: **Tutorial**', true)).toEqual({ kind: null, text: '' });
  });

  it('shows a first line at once when what follows the colon is no kind (PR #110 review)', () => {
    for (const line of [
      'Kind: MIT license is a permissive license',
      '类型：这里介绍了三种实现方式',
      '类型：教程很长',
    ]) {
      expect(answerKind(line, true)).toEqual({ kind: null, text: line });
    }
  });

  it('shows a finished first line that only looked like the start of one', () => {
    expect(answerKind('类型', false)).toEqual({ kind: null, text: '类型' });
  });
});
