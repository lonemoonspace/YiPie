/**
 * What the first-run page offers (docs/development-plan.md §4.8): services to
 * paste a key for, services that had a free allowance when this list was
 * made, and local servers to look for. This list lives in the extension
 * only: the store listing names no services (it was once refused for that).
 */
export interface StartService {
  /** Stable id, also the key of its note in the message tables. */
  id: string;
  name: string;
  baseURL: string;
  /** Where to create a key. */
  keyURL: string;
  /** Filled in when the service lists no models. */
  model: string;
  /**
   * What to choose from the service's list: small, general models, best
   * first. `*` stands for a version number, and the newest of the first
   * family on the list is taken: names go out of service every few months,
   * families last longer. `npm run check:models` checks both before a release.
   */
  families: readonly string[];
  /**
   * What its free allowance covers: every model, or only `some`: those named
   * `…:free` and those in `families`. Absent where every model costs money.
   */
  free?: 'all' | 'some';
}

/** Services with a key the user already has. */
export const KEY_SERVICES: readonly StartService[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    keyURL: 'https://platform.openai.com/api-keys',
    model: 'gpt-6-luna',
    families: ['gpt-*-luna', 'gpt-*-mini', 'gpt-*-terra'],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    keyURL: 'https://platform.deepseek.com/api_keys',
    model: 'deepseek-flash',
    families: ['deepseek-flash', 'deepseek-v*-flash'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    keyURL: 'https://openrouter.ai/keys',
    model: 'openai/gpt-6-luna',
    families: ['openai/gpt-*-luna', 'deepseek/deepseek-v*-flash', 'google/gemini-*-flash'],
  },
  {
    id: 'dashscope',
    name: '阿里云百炼',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyURL: 'https://bailian.console.aliyun.com/?apiKey=1',
    model: 'qwen3.8-flash',
    families: ['qwen*-flash', 'qwen*-plus'],
  },
  {
    id: 'zhipu',
    name: '智谱',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    keyURL: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    model: 'glm-5.3-flash',
    families: ['glm-*-flash'],
  },
  {
    id: 'moonshot',
    name: 'Moonshot',
    baseURL: 'https://api.moonshot.cn/v1',
    keyURL: 'https://platform.moonshot.cn/console/api-keys',
    model: 'kimi-k3.1-pro',
    families: ['kimi-k*-pro', 'kimi-k*'],
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyURL: 'https://cloud.siliconflow.cn/account/ak',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash',
    families: ['deepseek-ai/DeepSeek-V*-Flash', 'zai-org/GLM-*-Flash', 'Qwen/Qwen*-*B'],
  },
  {
    id: 'groq',
    name: 'Groq',
    baseURL: 'https://api.groq.com/openai/v1',
    keyURL: 'https://console.groq.com/keys',
    model: 'openai/gpt-oss-120b',
    families: ['openai/gpt-oss-*b', 'qwen/qwen*-*b'],
  },
];

/**
 * Services that had a free allowance in 2026-12, with the models that use
 * it. Allowances change: the page says so and links to each service.
 */
export const FREE_SERVICES: readonly StartService[] = [
  {
    id: 'zhipu-free',
    name: '智谱',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    keyURL: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    model: 'glm-4.7-flash',
    families: ['glm-4.*-flash', 'glm-4-flash-*'],
    free: 'some',
  },
  {
    id: 'siliconflow-free',
    name: '硅基流动',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyURL: 'https://cloud.siliconflow.cn/account/ak',
    model: 'Qwen/Qwen3-8B',
    families: ['Qwen/Qwen3-8B', 'Qwen/Qwen3.5-4B', 'Qwen/Qwen2.5-7B-Instruct', 'THUDM/GLM-Z1-9B-*'],
    free: 'some',
  },
  {
    id: 'openrouter-free',
    name: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    keyURL: 'https://openrouter.ai/keys',
    // Chooses among its free models by itself.
    model: 'openrouter/free',
    families: ['z-ai/glm-*:free', 'deepseek/deepseek-v*-flash:free', 'google/gemma-*-*b-it:free'],
    free: 'some',
  },
  {
    id: 'groq-free',
    name: 'Groq',
    baseURL: 'https://api.groq.com/openai/v1',
    keyURL: 'https://console.groq.com/keys',
    model: 'openai/gpt-oss-120b',
    families: ['openai/gpt-oss-*b', 'qwen/qwen*-*b'],
    free: 'all',
  },
  {
    id: 'gemini-free',
    name: 'Google AI Studio',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyURL: 'https://aistudio.google.com/apikey',
    // Always the current Flash model.
    model: 'gemini-flash-latest',
    families: ['gemini-*-flash', 'gemini-*-flash-lite'],
    free: 'all',
  },
];

/** Local servers the first-run page looks for, at their default addresses. */
export const LOCAL_SERVERS: readonly { name: string; baseURL: string }[] = [
  { name: 'Ollama', baseURL: 'http://localhost:11434/v1' },
  { name: 'LM Studio', baseURL: 'http://localhost:1234/v1' },
];

/** Models a service lists that cannot answer a chat request. */
const NOT_CHAT =
  /embed|minilm|bge-|clip|rerank|whisper|tts|asr|audio|speech|voice|transcri|orpheus|realtime|-live|dall-e|image|video|sora|moderation|guard|decision|decider/i;

/** Models that answer, but were made for another job than a summary. */
const SPECIALIZED = /cod[ei]|cyber|legal|health|math|search|ocr|translat|[-/]mt-|tool/i;

/**
 * The model to choose first from a service's list, null to leave the choice
 * to the user: the newest of the first of its families that the list has. An
 * address of the user's own is tried with the families of every service above.
 * A list without any of them says little about cost: a paid service's other
 * models may ask a hundred times the price, so none is chosen there; elsewhere
 * it is the first general chat model in the service's own order.
 */
export function pickModel(
  listed: readonly string[],
  service: Pick<StartService, 'families' | 'free'> | null,
): string | null {
  const chat = chatModels(listed);
  const families = (
    service?.families ?? [...KEY_SERVICES, ...FREE_SERVICES].flatMap((known) => known.families)
  ).map(familyPattern);
  const candidates =
    service?.free === 'some'
      ? chat.filter((id) => id.endsWith(':free') || families.some((family) => family.test(id)))
      : chat;
  for (const family of families) {
    const newest = newestOf(candidates, family);
    if (newest !== null) return newest;
  }
  if (service !== null && service.free === undefined) return null;
  return candidates.find((id) => !SPECIALIZED.test(id)) ?? candidates[0] ?? null;
}

/** Whether `id` is of a family the service names, rather than what `pickModel` falls back on. */
export function isOfFamily(id: string, { families }: Pick<StartService, 'families'>): boolean {
  return families.some((family) => familyPattern(family).test(id));
}

/**
 * The chat models on a local server's list, each once, in the server's own
 * order (Ollama lists the most recently used first), for the panel's menu.
 */
export function chatModels(listed: readonly string[]): string[] {
  return [...new Set(listed)].filter((id) => !NOT_CHAT.test(id));
}

/** A family as a pattern: each `*` a version number, after any prefix (`models/`). */
function familyPattern(family: string): RegExp {
  const source = family.replaceAll('.', '\\.').replaceAll('*', '(\\d+(?:\\.\\d+)*)');
  return new RegExp(`^(?:.*/)?${source}$`, 'i');
}

/** The id in `family` with the highest version, the first listed among equals. */
function newestOf(ids: readonly string[], family: RegExp): string | null {
  let newest: { id: string; versions: string[] } | null = null;
  for (const id of ids) {
    const match = family.exec(id);
    if (match === null) continue;
    const versions = match.slice(1);
    if (newest === null || isNewer(versions, newest.versions)) newest = { id, versions };
  }
  return newest?.id ?? null;
}

/** Whether `a` is a later version than `b`, number by number: 5.10 is after 5.9, and 4.1 after 4. */
function isNewer(a: readonly string[], b: readonly string[]): boolean {
  for (const [index, version] of a.entries()) {
    const order = version.localeCompare(b[index] ?? '', 'en', { numeric: true });
    if (order !== 0) return order > 0;
  }
  return false;
}
