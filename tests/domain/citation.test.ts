import { describe, expect, it } from 'vitest';
import {
  CITATION,
  checkCitations,
  citationCoverage,
  findQuote,
  outsideCodeBlocks,
  plainCitations,
  quotesOf,
  unwrapQuote,
} from '@/domain/citation';

/** The text a match covers, read back from the chunks. */
function covered(chunks: string[], quote: string): string[] {
  return findQuote(chunks, quote).map(({ start, end }) => {
    let text = '';
    for (let chunk = start.chunk; chunk <= end.chunk; chunk += 1) {
      const value = chunks[chunk] ?? '';
      text += value.slice(
        chunk === start.chunk ? start.offset : 0,
        chunk === end.chunk ? end.offset : value.length,
      );
    }
    return text;
  });
}

describe('findQuote', () => {
  it('finds a passage, and every place it occurs', () => {
    expect(covered(['甲乙丙。甲乙丙。'], '乙丙')).toEqual(['乙丙', '乙丙']);
  });

  it('finds nothing when the page does not say it', () => {
    expect(findQuote(['一瞥是一个浏览器扩展。'], '一瞥是一个网站')).toEqual([]);
    expect(findQuote(['正文'], '   ')).toEqual([]);
  });

  it('matches across element boundaries', () => {
    const chunks = ['它在页面里打开', '一个', '浮动面板，把正文交给模型。'];
    expect(findQuote(chunks, '打开一个浮动面板')).toEqual([
      { start: { chunk: 0, offset: 5 }, end: { chunk: 2, offset: 4 } },
    ]);
  });

  it('forgives differences in whitespace, case and full-width forms', () => {
    expect(covered(['The panel  runs\nin an extension frame.'], 'the panel runs in an')).toEqual([
      'The panel  runs\nin an',
    ]);
    expect(covered(['版本 ２．０ 已发布'], '版本2.0已发布')).toEqual(['版本 ２．０ 已发布']);
    expect(covered(['A B'], 'a b')).toEqual(['A B']);
  });

  it('forgives quotation marks, dashes and dots written another way (#86)', () => {
    const news = '“It’s the ‘biggest’ deal of 2019–2024,” she said — twice.';
    expect(covered([news], `"It's the 'biggest' deal of 2019-2024," she said - twice.`)).toEqual([
      news,
    ]);
    // Single for double, as when a passage is nested in marks of its own.
    expect(covered(['He said "no" twice.'], "said 'no' twice")).toEqual(['said "no" twice']);
    expect(covered(['他说：“先看『总结』再说。”'], '他说：「先看“总结”再说。」')).toHaveLength(1);
    expect(covered(['列奥纳多·达·芬奇的手稿'], '列奥纳多・达•芬奇')).toEqual(['列奥纳多·达·芬奇']);
    expect(covered(['身高 5′6″，营业 9〜18 時'], `5'6"，营业 9～18 時`)).toHaveLength(1);
  });

  it('passes over characters nobody sees, and marks them with the passage (#86)', () => {
    const page = '前文\u200b inter\u00adnational\ufeff trade\u200b 后文';
    expect(covered([page], 'international trade')).toEqual(['inter\u00adnational\ufeff trade']);
    expect(covered(['international trade'], 'inter\u00adnational\u200b trade')).toHaveLength(1);
    // As text or as a colourful sign, the heart is the same one.
    expect(covered(['我❤️网页'], '我❤网页')).toEqual(['我❤️网页']);
    expect(findQuote(['\u200b\u200b'], '\u200b')).toEqual([]);
  });

  it('still tells a minus sign or a range from its absence (#86)', () => {
    expect(covered(['气温 −5 度'], '气温 -5 度')).toEqual(['气温 −5 度']);
    expect(findQuote(['气温 5 度'], '气温 −5 度')).toEqual([]);
    expect(findQuote(['第 10–20 页'], '第 1020 页')).toEqual([]);
    expect(findQuote(['约 〜5 度'], '约 -5 度')).toEqual([]);
  });

  it('spans a passage whose middle the model left out, from the first part to the last', () => {
    const chunks = ['一瞥把当前网页交给模型服务，在浮动面板里给出总结。下一段。'];
    expect(covered(chunks, '一瞥把当前网页……给出总结')).toEqual([
      '一瞥把当前网页交给模型服务，在浮动面板里给出总结',
    ]);
    expect(findQuote(chunks, '给出总结……一瞥把当前网页')).toEqual([]);
  });

  it('spans each start of the first part to the nearest later part within reach (#52)', () => {
    expect(covered(['甲一乙。甲二乙。'], '甲……乙')).toEqual(['甲一乙', '甲二乙']);
    // The first start is too far from the later part; the second is not.
    const far = `甲${'中'.repeat(500)}甲近乙`;
    expect(covered([far], '甲……乙')).toEqual(['甲近乙']);
    expect(covered(['甲乙丙。甲丙。'], '甲……丙……丙')).toEqual(['甲乙丙。甲丙']);
  });

  it('stays fast on a long page full of the first part (#52)', () => {
    const page = 'the '.repeat(50_000);
    const started = performance.now();
    // A later part the page lacks, and one only at the far end, within
    // reach of the last few starts alone.
    expect(findQuote([page], 'the……missing words')).toEqual([]);
    const ends = findQuote([`${page}end`], 'the……end');
    expect(ends).toHaveLength(20);
    expect(ends[0]?.start.offset).toBeGreaterThan(page.length - 1_000);
    // Loose on purpose, for slow CI machines: the scan this replaced took
    // about 10 s here, the cached one about 0.1 s.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('maps a match back past empty and whitespace-only chunks', () => {
    const chunks = ['前言', '', '  \n', '它在页面里', '', '打开面板', ' ', '后记'];
    expect(findQuote(chunks, '页面里打开')).toEqual([
      { start: { chunk: 3, offset: 2 }, end: { chunk: 5, offset: 2 } },
    ]);
    expect(covered(chunks, '后记')).toEqual(['后记']);
    expect(covered(chunks, '前言')).toEqual(['前言']);
  });

  it('maps a character that normalizes to several back to the whole of it', () => {
    // NFKC writes ㍿ (one character) as 株式会社.
    expect(covered(['甲㍿乙'], '式会')).toEqual(['㍿']);
    expect(covered(['甲㍿乙'], '社乙')).toEqual(['㍿乙']);
  });

  it('maps every match in one long chunk, overlapping ones too', () => {
    expect(findQuote(['甲甲甲甲'], '甲甲甲')).toEqual([
      { start: { chunk: 0, offset: 0 }, end: { chunk: 0, offset: 3 } },
      { start: { chunk: 0, offset: 1 }, end: { chunk: 0, offset: 4 } },
    ]);
    expect(covered(['A b c, a B c.', '乙 abc'], 'abc')).toEqual(['A b c', 'a B c', 'abc']);
  });

  it('keeps offsets right around characters outside the BMP', () => {
    expect(covered(['😀一瞥😀'], '一瞥')).toEqual(['一瞥']);
  });
});

describe('citations in model output', () => {
  it('recognizes [[passage]] on one line', () => {
    expect(CITATION.exec('见 [[原文片段]]。')?.[1]).toBe('原文片段');
    expect(CITATION.exec('[[跨\n行]]')).toBeNull();
    expect(CITATION.exec('[[]]')).toBeNull();
  });

  it('takes short parts in brackets as part of the passage (#87)', () => {
    expect(CITATION.exec('见 [[铁塔建于 1889 年[1]，高 330 米]]。')?.[1]).toBe(
      '铁塔建于 1889 年[1]，高 330 米',
    );
    // A passage that starts or ends with one.
    expect(CITATION.exec('[[[图] 铁塔]]')?.[1]).toBe('[图] 铁塔');
    expect(CITATION.exec('[[铁塔建于 1889 年[1][2]]]。')?.[1]).toBe('铁塔建于 1889 年[1][2]');
    // One that never closes does not swallow the next one.
    expect(quotesOf('要点 [[没写完 [1] 另见 [[第二处]]')).toEqual(['第二处']);
    expect(CITATION.exec('矩阵 [[1, 2], [3, 4]]')).toBeNull();
    expect(CITATION.exec(`[[甲[${'长'.repeat(41)}]乙]]`)).toBeNull();
  });

  it('writes quotes as plain text for copying', () => {
    expect(plainCitations('要点 [[ 原文 ]]，另见 [[第二处[1]]]')).toBe(
      '要点 「原文」，另见 「第二处[1]」',
    );
    expect(plainCitations('Point [[ a quote ]].', 'en')).toBe('Point “a quote”.');
  });
});

describe('quotesOf', () => {
  it('lists each quote once, trimmed, in order', () => {
    expect(quotesOf('甲 [[ 第一句 ]] 乙 [[第二句]] 丙 [[第一句]]')).toEqual(['第一句', '第二句']);
  });

  it('skips blank quotes and passages that span lines', () => {
    expect(quotesOf('[[   ]] [[跨\n行]] 没有引用')).toEqual([]);
  });
});

describe('checkCitations', () => {
  const page = '一瞥在页面里打开一个浮动面板。The answer streams in as it is written.';

  it('marks each quote as found in the text or not, and counts them', () => {
    expect(
      checkCitations(
        '要点 [[打开一个 浮动面板]]，编造 [[页面上没有这句]]，又 [[打开一个浮动面板]]',
        page,
      ),
    ).toEqual({
      found: { '打开一个 浮动面板': true, 页面上没有这句: false, 打开一个浮动面板: true },
      total: 3,
      matched: 2,
    });
  });

  it('counts a quote made twice twice, as the panel numbers it', () => {
    expect(checkCitations('[[浮动面板]] 又 [[ 浮动面板 ]] 和 [[没有的]]', page)).toMatchObject({
      total: 3,
      matched: 2,
    });
  });

  it('takes any text as a quote, __proto__ included', () => {
    const check = checkCitations('[[__proto__]] [[constructor]]', '__proto__');
    expect(check?.found['__proto__']).toBe(true);
    expect(Object.hasOwn(check?.found ?? {}, 'constructor')).toBe(true);
    expect(check?.found['constructor']).toBe(false);
  });

  it('forgives what copying changes, as findQuote does', () => {
    expect(checkCitations('[[the ANSWER streams … as it is written]]', page)).toMatchObject({
      total: 1,
      matched: 1,
    });
  });

  it('is null for an answer without quotes', () => {
    expect(checkCitations('没有引用的回答', page)).toBeNull();
  });

  it('finds nothing in an empty text', () => {
    expect(checkCitations('[[浮动面板]]', '')).toEqual({
      found: { 浮动面板: false },
      total: 1,
      matched: 0,
    });
  });
});

describe('footnote marks in the page or the quote (#87)', () => {
  // As an encyclopedia lays them out: the brackets and the number apart.
  const chunks = ['铁塔建于 1889 年', '[', '1', ']', '[', '注 2', ']', '，高 330 米', '[a]', '。'];

  it('match when both sides have them', () => {
    expect(covered(chunks, '建于1889年[1][注 2]，高330米')).toEqual([
      '建于 1889 年[1][注 2]，高 330 米',
    ]);
  });

  it('are passed over when the model left them out, and marked with the passage', () => {
    expect(covered(chunks, '建于1889年，高330米。')).toEqual([
      '建于 1889 年[1][注 2]，高 330 米[a]。',
    ]);
    // The match ends before a mark that follows it.
    expect(covered(chunks, '1889年，高330米')).toEqual(['1889 年[1][注 2]，高 330 米']);
    expect(covered(chunks, '「铁塔建于1889年，高330米」')).toEqual([
      '铁塔建于 1889 年[1][注 2]，高 330 米',
    ]);
    expect(covered(['One [note 1] two [2–4] three [5, 6] four.'], 'one two three four')).toEqual([
      'One [note 1] two [2–4] three [5, 6] four',
    ]);
  });

  it('are passed over when only the quote has them', () => {
    expect(covered(['铁塔建于 1889 年，高 330 米。'], '铁塔建于1889年[1]，高330米')).toEqual([
      '铁塔建于 1889 年，高 330 米',
    ]);
  });

  it('are found at every place, each mapped back to its own text', () => {
    const twice = ['甲[1]乙丙丁。', '又说甲乙[2]丙丁。'];
    expect(covered(twice, '甲乙丙丁')).toEqual(['甲[1]乙丙丁', '甲乙[2]丙丁']);
  });

  it('are found next to places without any, those as written first and each once', () => {
    const mixed = ['先说甲[1]乙丙丁。又说甲乙丙丁。再说甲乙丙丁[2]。'];
    expect(covered(mixed, '甲乙丙丁')).toEqual(['甲乙丙丁', '甲乙丙丁', '甲[1]乙丙丁']);
    expect(covered(mixed, '甲[1]乙丙丁')).toEqual(['甲[1]乙丙丁', '甲乙丙丁', '甲乙丙丁']);
    expect(findQuote(mixed, '甲乙丙丁', 2)).toHaveLength(2);
  });

  it('are not years, document numbers or words', () => {
    expect(findQuote(['国发[2023]15号文件'], '国发15号文件')).toEqual([]);
    expect(findQuote(['He [Trump] said so.'], 'He said so.')).toEqual([]);
  });

  it('leave too little to tell a short quote by', () => {
    expect(findQuote(['x 是未知数'], 'x[1]')).toEqual([]);
  });

  it('count as found when an answer is checked', () => {
    const page = '铁塔建于 1889 年[1]，高 330 米[2]。';
    expect(
      checkCitations(
        '高 [[1889年，高330米]]，早 [[铁塔建于 1889 年[1]]]，编 [[高 300 米[2]]]',
        page,
      ),
    ).toMatchObject({ total: 3, matched: 2 });
  });
});

describe('quotes wrapped in quotation marks', () => {
  it('match without the marks when the page lacks them', () => {
    const text = '一瞥把当前网页交给模型服务。';
    expect(checkCitations('要点 [[「把当前网页交给模型服务」]]', text)?.matched).toBe(1);
    expect(checkCitations('point [["交给模型服务"]]', text)?.matched).toBe(1);
    expect(covered([text], '“交给模型服务”')).toEqual(['交给模型服务']);
  });

  it('stay unmatched when the passage inside is too short to tell', () => {
    expect(checkCitations('要点 [[「模型」]]', '一瞥把当前网页交给模型服务。')?.matched).toBe(0);
  });

  it('match with the marks when the page has them', () => {
    expect(covered(['他说「好」。'], '「好」')).toEqual(['「好」']);
    // Then without them, where that is another place.
    expect(covered(['交给模型服务，即「交给模型服务」。'], '「交给模型服务」')).toEqual([
      '「交给模型服务」',
      '交给模型服务',
    ]);
  });

  it('leave book-title marks and lone marks alone', () => {
    expect(unwrapQuote('《三体》')).toBeNull();
    expect(unwrapQuote('「只有开头')).toBeNull();
    expect(unwrapQuote('「」')).toBeNull();
    expect(unwrapQuote(' 『一段内文』 ')).toBe('一段内文');
    // '…' is as often an apostrophe; a word or two would match almost anywhere.
    expect(unwrapQuote("'交给模型服务'")).toBeNull();
    expect(unwrapQuote('「好」')).toBeNull();
    expect(unwrapQuote('“a b c”')).toBeNull();
    expect(unwrapQuote('“a b c d”')).toBe('a b c d');
  });
});

describe('citationCoverage', () => {
  it('counts the points and the ones that quote the page', () => {
    const answer = [
      '> 结论一句话 [[原文一]]',
      '',
      '- **甲**：说明 [[原文二]]',
      '- **乙**：说明',
      '1. 第一步 [[原文三]] [[原文四]]',
      '',
      '普通段落 [[原文五]]',
    ].join('\n');
    expect(citationCoverage(answer)).toEqual({ points: 3, cited: 2, leadCited: true, quotes: 5 });
  });

  it('skips list items inside code blocks, and an empty quote', () => {
    const answer = ['> 结论', '```', '- [[不算]]', '```', '- 要点 [[ ]]'].join('\n');
    expect(citationCoverage(answer)).toEqual({ points: 1, cited: 0, leadCited: false, quotes: 0 });
  });

  it('is all zero for an empty answer', () => {
    expect(citationCoverage('')).toEqual({ points: 0, cited: 0, leadCited: false, quotes: 0 });
  });
});

describe('outsideCodeBlocks', () => {
  it('drops fenced blocks with their fences, and keeps the rest', () => {
    expect(outsideCodeBlocks('甲\n```\n- [[乙]]\n```\n丙\n~~~js\n丁\n~~~')).toBe('甲\n丙');
  });
});
