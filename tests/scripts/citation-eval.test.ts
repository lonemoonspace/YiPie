import { describe, expect, it } from 'vitest';
import {
  formatTable,
  parsePage,
  scoreAnswer,
  stripThinking,
  summarize,
  type EvalRecord,
} from '../../scripts/lib/citation-eval.ts';

describe('parsePage', () => {
  it('reads the header, then the text after the --- line', () => {
    const page = parsePage(
      'p',
      'title: 标题\nurl: https://a.test/\nlang: zh-CN\nquestion: 为什么？\n---\n正文\n',
    );
    expect(page).toEqual({
      name: 'p',
      title: '标题',
      url: 'https://a.test/',
      lang: 'zh-CN',
      question: '为什么？',
      text: '正文',
    });
  });

  it('fills in what the header leaves out, and refuses a file without text', () => {
    expect(parsePage('p', '---\ntext')).toMatchObject({ title: 'p', question: null, lang: '' });
    expect(() => parsePage('p', 'title: x\n')).toThrow('---');
    expect(() => parsePage('p', 'title: x\n---\n  \n')).toThrow('empty');
  });
});

describe('scoreAnswer', () => {
  it('counts cited points and the quotes the page has', () => {
    const answer = '> 结论\n\n- 甲 [[原文一]]\n- 乙 [[「原文第二段」]]\n- 丙 [[编的]]\n- 丁';
    expect(scoreAnswer(answer, '这是原文一，那是原文第二段。')).toEqual({
      points: 4,
      cited: 3,
      leadCited: false,
      quotes: 3,
      verified: 2,
      unverified: ['编的'],
    });
  });

  it('leaves quotes in code blocks out of both counts', () => {
    const answer = '> 结论\n\n- 要点 [[原文在这]]\n\n```\n示例 [[代码示例]]\n```\n';
    expect(scoreAnswer(answer, '原文在这。代码示例。结尾。')).toMatchObject({
      quotes: 1,
      verified: 1,
      unverified: [],
    });
  });

  it('is empty for an answer that quotes nothing', () => {
    expect(scoreAnswer('> 只有结论', '正文')).toMatchObject({
      quotes: 0,
      verified: 0,
      unverified: [],
    });
  });
});

describe('stripThinking', () => {
  it('drops a leading think block only', () => {
    expect(stripThinking('<think>\n想\n</think>\n> 结论')).toBe('> 结论');
    expect(stripThinking('> 结论 <think>x</think>')).toBe('> 结论 <think>x</think>');
  });
});

describe('summarize and formatTable', () => {
  const record = (answer: string, extra: Partial<EvalRecord> = {}): EvalRecord => ({
    model: 'm',
    prompt: '网页总结',
    page: 'p',
    kind: 'summary',
    run: 1,
    answer,
    score: scoreAnswer(answer, '原文'),
    ms: 1,
    ...extra,
  });

  it('adds up the records of each model, prompt and kind', () => {
    const rows = summarize([
      record('- 甲 [[原文]]\n- 乙'),
      record('- 丙'),
      record('', { score: null, error: 'HTTP 500' }),
      record('> 答 [[原文]]', { kind: 'follow-up' }),
    ]);
    // Sorted by model, prompt and kind, whatever order the requests finished in.
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'follow-up',
        answers: 1,
        leadCited: 1,
        quotes: 1,
        verified: 1,
      }),
      expect.objectContaining({
        kind: 'summary',
        answers: 2,
        failed: 1,
        points: 3,
        cited: 1,
        bare: 1,
        quotes: 1,
        verified: 1,
      }),
    ]);
    const table = formatTable(rows).split('\n');
    expect(table).toHaveLength(4);
    expect(table[3]).toContain('1/3 33%');
    expect(table[3]).toContain('2 (+1 failed)');
    // A summary's first line is the conclusion, so its lead column says nothing.
    expect(table[3]?.split(/\s{2,}/)[6]).toBe('–');
    expect(table[2]?.split(/\s{2,}/)[6]).toBe('1/1');
    // 网页总结 takes eight columns in a terminal but four string units, so the
    // next column lines up on screen four units earlier than in the header.
    expect(table[3]?.indexOf('summary')).toBe((table[0]?.indexOf('kind') ?? 0) - 4);
  });

  it('lists models in order, whichever finished first', () => {
    const rows = summarize([record('- 甲', { model: 'b' }), record('- 乙', { model: 'a' })]);
    expect(rows.map((row) => row.model)).toEqual(['a', 'b']);
  });
});
