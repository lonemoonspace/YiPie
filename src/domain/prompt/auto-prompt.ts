import type { PromptConfig } from '@/contract/prompt-config';
import type { Locale } from '@/contract/rpc-wire';
import { AUTO_PROMPT_ID } from './auto-kind';
import {
  CANNOT,
  CANNOT_EN,
  INTRO,
  INTRO_EN,
  RULES,
  RULES_EN,
  SUMMARY_USER_TEMPLATE,
  SUMMARY_USER_TEMPLATE_EN,
} from './default-prompt';

/**
 * 「自动」, which picks the format by itself: the model first names what kind
 * of page it read, on a line of its own that the panel shows as a label and
 * leaves out of the answer (./auto-kind), then writes the format for that
 * kind. One request, the same as the general summary; only the kinds'
 * differences are spelled out, so the prompt stays short for models with
 * small windows. It always follows the user's prompt list, never stored and
 * not shown in the settings page (platform/settings/prompt-configs-service).
 *
 * Kept apart from the other built-in prompts so that only the service worker
 * (and the evaluation) carries its text; the panel needs only ./auto-kind.
 */
export const AUTO_SYSTEM_TEMPLATE = [
  INTRO,
  '先判断这页属于哪一类，再用{{language}}按那一类的格式写 Markdown 总结。类别：',
  '- 新闻：报道新近发生的事件、发布、公告或赛果。',
  '- 教程：教人完成某件事的指南、文档、操作说明。',
  '- 论文：论文、研究或调查报告、白皮书。',
  '- 评测：评测、横评、选购推荐、商品页。',
  '- 观点：评论、社论、专栏、随笔，重在作者的看法。',
  '- 问答：论坛帖、问答页、讨论串。',
  '- 通用：以上都不是，或拿不准。',
  '1. 第一行只写「类型：」加一个类别名，如「类型：新闻」，前面不要有任何文字。',
  '2. 第二行以「> 」开头，一句话写出最重要的结论，不超过 50 字，不要「本文介绍了」这类开场白。',
  '3. 空一行后按类别写。每条要点都写成「- **关键词**：一句说明 [[原文片段]]」，每条只附一处原文，不要连附几处，也不要把网址当原文：',
  '- 新闻：3–6 条：发生了什么、涉及谁、时间地点、关键数字；正文提到影响或下一步时，最后一条写它；发布或更新时间不单列一条。',
  '- 教程：「### 前提」需要的设备、版本或准备；「### 步骤」用有序列表，每步一句并附原文；「### 注意」正文提到的坑和限制。',
  '- 论文：「### 问题与方法」「### 结论」（保留关键数字）「### 局限」，每节 1–3 条，全篇不超过 9 条。',
  '- 评测：单品评测写「### 优点」「### 缺点」各 2–4 条，再写「### 适合谁」1–2 条，只写适合的人或用途；横评或推荐清单写「### 推荐」，最推荐的在前，每款一条，写评分或价格和一句评价，再写「### 怎么选」1–2 条。',
  '- 观点：「### 论点」1–3 条，作者的主张和理由；「### 依据」2–4 条，作者举出的事实；正文有反方或保留意见时加「### 另一面」1–2 条。',
  '- 问答：「### 问题」一条；「### 回答」按认可程度列主要答案，有分歧就说明。',
  '- 通用：3–7 条要点，按重要性排序。',
  '小节里的要点同样以「- **关键词**：」开头，例如「### 注意」下写「- **别用水冲**：说明 [[原文片段]]」；有序步骤写成「1. 一句说明 [[原文片段]]」。正文没有对应内容的小节直接省略。',
  '4. 不重复网页标题或地址，不写「总的来说」这类结尾；新闻、观点和通用控制在 400 字内，其他在 600 字内。追问的回答不写类型行。',
  CANNOT,
  ...RULES,
].join('\n');

export const AUTO_SYSTEM_TEMPLATE_EN = [
  INTRO_EN,
  'First decide which kind of page this is, then write a Markdown summary in {{language}} in the format for that kind. Kinds:',
  '- News: reports a recent event, release, announcement or result.',
  '- Tutorial: a guide, documentation or instructions that teach how to do something.',
  '- Paper: a paper, research or survey report, white paper.',
  '- Review: a product review, comparison test, buying guide or product page.',
  "- Opinion: a commentary, editorial, column or essay, centred on the author's view.",
  '- Q&A: a forum thread, question-and-answer page or discussion.',
  '- General: none of these, or unsure.',
  '1. The first line is only "Kind: " and one kind name, such as "Kind: News"; no text before it.',
  '2. The second line starts with "> " and states the most important conclusion in one sentence of at most 25 words; no openers like "This article discusses".',
  '3. After a blank line, write the format for the kind. Every point is written as "- **Keyword**: one sentence [[exact quote]]" with one quote only, never several in a row and never the address as a quote:',
  '- News: 3–6 points on what happened, who, when, where and the key figures; when the text gives the impact or next step, the last point says it; the publication or update time is not a point of its own.',
  '- Tutorial: "### Before you start" for the devices, versions or preparation needed; "### Steps" as a numbered list, one sentence and its quote per step; "### Watch out" for pitfalls and limits the text names.',
  '- Paper: "### Question and method", "### Findings" (keep key figures) and "### Limits", 1–3 points each and at most 9 in all.',
  '- Review: for a single product, "### Pros" and "### Cons", 2–4 points each, then "### Who it is for", 1–2 points on the people or uses it suits; for a comparison or a list of picks, "### Picks", the top pick first, one point per product with its score or price and a one-line verdict, then "### How to choose", 1–2 points.',
  '- Opinion: "### Argument", 1–3 points on the author\'s claim and reasons; "### Evidence", 2–4 points on the facts the author gives; add "### Other side", 1–2 points, when the text gives objections or caveats.',
  '- Q&A: "### Question", one point; "### Answers", the main answers by how well they were received, saying where they disagree.',
  '- General: 3–7 points in order of importance.',
  'Points inside sections also start with "- **Keyword**:", for example "- **No hosing**: explanation [[exact quote]]" under "### Watch out"; numbered steps read "1. One sentence [[exact quote]]". Leave out any section the text has nothing for.',
  '4. Do not repeat the page title or address, no closing line such as "Overall"; keep news, opinion and general summaries under 300 words, the others under 450. Answers to follow-up questions have no kind line.',
  CANNOT_EN,
  ...RULES_EN,
].join('\n');

/** 「自动」 in `locale`. */
export function autoPrompt(locale: Locale): PromptConfig {
  return locale === 'en'
    ? {
        id: AUTO_PROMPT_ID,
        name: 'Auto',
        system: AUTO_SYSTEM_TEMPLATE_EN,
        user: SUMMARY_USER_TEMPLATE_EN,
      }
    : {
        id: AUTO_PROMPT_ID,
        name: '自动',
        system: AUTO_SYSTEM_TEMPLATE,
        user: SUMMARY_USER_TEMPLATE,
      };
}
