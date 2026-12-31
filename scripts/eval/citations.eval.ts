// Measures how well models quote the page (`npm run eval:citations`). It sends
// real requests to a model service you name, so it never runs with the unit
// tests, and it needs a key only you have. Settings, as environment variables:
//
//   YIPIE_EVAL_BASE_URL     OpenAI-compatible base URL (required)
//   YIPIE_EVAL_MODELS       model names, comma-separated (required)
//   YIPIE_EVAL_API_KEY      API key (leave out for a local service)
//   YIPIE_EVAL_PROMPTS      built-in prompt ids to try (default: all three and
//                           builtin-auto, the one that picks its own format)
//   YIPIE_EVAL_PROMPT_FILE  JSON of other prompts to try instead, as
//                           { "zh-Hans": [{ id, name, system, user }], "en": [...] }
//                           (scripts/eval/baseline-v0.2.1.json holds v0.2.1's)
//   YIPIE_EVAL_LOCALE       zh-Hans, en, or page (default: by the page's lang)
//   YIPIE_EVAL_PAGES        folder of page files (default: scripts/eval/pages)
//   YIPIE_EVAL_RUNS         times to run each request (default: 1)
//   YIPIE_EVAL_EXTRA_BODY   JSON merged into each request body
//   YIPIE_EVAL_CONCURRENCY  requests at once (default: 2)
//   YIPIE_EVAL_DELAY_MS     pause before each request (default: 0), for services
//                           that sign out an account used without a break
//
// It prints a table and writes every answer to .output/citation-eval/.
// Behind an HTTPS proxy, Node's fetch needs NODE_USE_ENV_PROXY=1 (Node 22.21 and later).
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { PromptConfig } from '@/contract/prompt-config';
import type { Locale } from '@/contract/rpc-wire';
import { buildChatRequest, type ChatMessage } from '@/domain/llm/request';
import { autoPrompt } from '@/domain/prompt/auto-prompt';
import { builtinPrompts } from '@/domain/prompt/default-prompt';
import { conversationMessages, pageContent, promptValues } from '@/domain/prompt/messages';
import {
  formatTable,
  parsePage,
  scoreAnswer,
  stripThinking,
  summarize,
  type EvalKind,
  type EvalPage,
  type EvalRecord,
} from '../lib/citation-eval.ts';

const env = process.env;
/** Straight to the terminal: the test runner would hold back console output. */
const print = (text: string) => process.stdout.write(`${text}\n`);
const LANGUAGE: Record<Locale, string> = { 'zh-Hans': '简体中文', en: 'English' };

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/** The prompts to try in each language; a prompt file may give only one language. */
type Prompts = Partial<Record<Locale, PromptConfig[]>>;

async function loadPrompts(): Promise<Prompts> {
  const file = env.YIPIE_EVAL_PROMPT_FILE;
  const all: Prompts =
    file === undefined || file === ''
      ? {
          'zh-Hans': [...builtinPrompts('zh-Hans'), autoPrompt('zh-Hans')],
          en: [...builtinPrompts('en'), autoPrompt('en')],
        }
      : (JSON.parse(await readFile(file, 'utf8')) as Prompts);
  const wanted = list(env.YIPIE_EVAL_PROMPTS);
  if (wanted.length === 0) return all;
  return {
    'zh-Hans': (all['zh-Hans'] ?? []).filter((prompt) => wanted.includes(prompt.id)),
    en: (all.en ?? []).filter((prompt) => wanted.includes(prompt.id)),
  };
}

async function loadPages(): Promise<EvalPage[]> {
  const folder = env.YIPIE_EVAL_PAGES ?? path.join('scripts', 'eval', 'pages');
  const names = (await readdir(folder)).filter((name) => name.endsWith('.txt')).sort();
  return Promise.all(
    names.map(async (name) =>
      parsePage(name.replace(/\.txt$/, ''), await readFile(path.join(folder, name), 'utf8')),
    ),
  );
}

function localeOf(page: EvalPage): Locale {
  const setting = env.YIPIE_EVAL_LOCALE;
  if (setting === 'zh-Hans' || setting === 'en') return setting;
  return page.lang.toLowerCase().startsWith('zh') ? 'zh-Hans' : 'en';
}

async function complete(model: string, messages: readonly ChatMessage[]): Promise<string> {
  const extraBody = JSON.parse(env.YIPIE_EVAL_EXTRA_BODY ?? '{}') as Record<string, unknown>;
  const request = buildChatRequest(
    {
      baseURL: env.YIPIE_EVAL_BASE_URL ?? '',
      apiKey: env.YIPIE_EVAL_API_KEY ?? '',
      model,
      headers: {},
      extraBody,
      streamUsage: false,
    },
    messages,
  );
  const response = await fetch(request.url, {
    method: 'POST',
    headers: { ...request.headers, Accept: 'application/json' },
    body: JSON.stringify({ ...request.body, stream: false }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
  const json = JSON.parse(body) as { choices?: { message?: { content?: unknown } }[] };
  const content = json.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error(`no answer in: ${body.slice(0, 300)}`);
  return stripThinking(content);
}

interface Job {
  model: string;
  prompt: PromptConfig;
  locale: Locale;
  page: EvalPage;
  run: number;
}

/** The summary, then the page's follow-up question asked after it. */
async function evaluate({ model, prompt, locale, page, run }: Job): Promise<EvalRecord[]> {
  const values = promptValues(
    { title: page.title, url: page.url, selection: '' },
    pageContent({ text: page.text, truncated: false }),
    LANGUAGE[locale],
  );
  const records: EvalRecord[] = [];
  const ask = async (kind: EvalKind, messages: ChatMessage[]) => {
    const delay = Number(env.YIPIE_EVAL_DELAY_MS ?? '0') || 0;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const started = Date.now();
    const base = { model, prompt: prompt.name, page: page.name, kind, run };
    try {
      const answer = await complete(model, messages);
      const record = {
        ...base,
        answer,
        score: scoreAnswer(answer, page.text),
        ms: Date.now() - started,
      };
      records.push(record);
      return answer;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      records.push({ ...base, answer: '', score: null, error: message, ms: Date.now() - started });
      return null;
    }
  };
  const summary = await ask('summary', conversationMessages(prompt, values, [], null));
  if (summary !== null && page.question !== null) {
    const history = [{ role: 'assistant' as const, content: summary }];
    await ask('follow-up', conversationMessages(prompt, values, history, page.question));
  }
  return records;
}

async function inParallel<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      results.push(await work(item));
      process.stdout.write('.');
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, limit) }, worker));
  process.stdout.write('\n');
  return results;
}

const configured = (env.YIPIE_EVAL_BASE_URL ?? '') !== '' && list(env.YIPIE_EVAL_MODELS).length > 0;

test.runIf(configured)('citation coverage', async () => {
  const prompts = await loadPrompts();
  const pages = await loadPages();
  const runs = Math.max(1, Number(env.YIPIE_EVAL_RUNS ?? '1') || 1);
  const jobs: Job[] = [];
  for (const model of list(env.YIPIE_EVAL_MODELS))
    for (const page of pages) {
      const locale = localeOf(page);
      for (const prompt of prompts[locale] ?? [])
        for (let run = 1; run <= runs; run += 1) jobs.push({ model, prompt, locale, page, run });
    }
  const concurrency = Number(env.YIPIE_EVAL_CONCURRENCY ?? '2') || 2;
  const records = (await inParallel(jobs, concurrency, evaluate)).flat();

  const table = formatTable(summarize(records));
  print(`\n${table}\n`);
  for (const record of records) {
    if (record.error !== undefined)
      print(`✗ ${record.model} · ${record.page} · ${record.kind}: ${record.error}`);
    for (const quote of record.score?.unverified ?? [])
      print(`? ${record.model} · ${record.prompt} · ${record.page}: not in the page: ${quote}`);
  }
  const folder = path.join('.output', 'citation-eval');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(file, `${JSON.stringify({ table, records }, null, 2)}\n`);
  print(`Answers written to ${file}`);
  expect(records.length).toBeGreaterThan(0);
});

// Fails rather than skips, so a run without settings is not mistaken for one that passed.
test.skipIf(configured)('citation coverage needs settings', () => {
  throw new Error(
    'Set YIPIE_EVAL_BASE_URL and YIPIE_EVAL_MODELS (and YIPIE_EVAL_API_KEY for a hosted service); see the top of scripts/eval/citations.eval.ts.',
  );
});
