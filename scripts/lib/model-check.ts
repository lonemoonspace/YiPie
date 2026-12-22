import { pickModel, type StartService } from '../../src/domain/onboarding.ts';

/** The parts used here of https://models.dev/api.json, keyed by provider and by model. */
export type Catalogue = Record<string, { models: Record<string, CatalogueModel> } | undefined>;

export interface CatalogueModel {
  /** `deprecated` once the service has announced its end; absent while it is current. */
  status?: string;
  /** US dollars per million tokens. */
  cost?: { input?: number; output?: number };
}

/** The catalogue's name for each address the first-run page offers. */
const PROVIDERS: Record<string, string> = {
  'https://api.openai.com/v1': 'openai',
  'https://api.deepseek.com/v1': 'deepseek',
  'https://openrouter.ai/api/v1': 'openrouter',
  'https://dashscope.aliyuncs.com/compatible-mode/v1': 'alibaba-cn',
  'https://open.bigmodel.cn/api/paas/v4': 'zhipuai',
  'https://api.moonshot.cn/v1': 'moonshotai-cn',
  'https://api.siliconflow.cn/v1': 'siliconflow-cn',
  'https://api.groq.com/openai/v1': 'groq',
  'https://generativelanguage.googleapis.com/v1beta/openai': 'google',
};

export interface ModelCheck {
  service: string;
  /** What the first-run page would choose from this list. */
  picked: string | null;
  /** The picked model's price, for a person to judge. */
  price: string;
  problems: string[];
}

/**
 * Whether the model names of the first-run page (src/domain/onboarding.ts)
 * are still in service. The catalogue is kept by volunteers: a problem here
 * is a reason to look at the service's own pages, not proof.
 */
export function checkStartModels(
  services: readonly StartService[],
  catalogue: Catalogue,
): ModelCheck[] {
  return services.map((service) => {
    const models = catalogue[PROVIDERS[service.baseURL] ?? '']?.models;
    if (models === undefined) {
      return { service: service.id, picked: null, price: '', problems: ['目录里没有这个服务'] };
    }
    const picked = pickModel(Object.keys(models), service);
    const problems = problemsOf(service.model, models, service);
    if (picked === null) problems.push('从它的列表里一个也选不出来');
    else if (picked !== service.model) problems.push(...problemsOf(picked, models, service));
    return {
      service: service.id,
      picked,
      price: picked === null ? '' : priceOf(models[picked]),
      problems,
    };
  });
}

function problemsOf(
  id: string,
  models: Record<string, CatalogueModel>,
  service: StartService,
): string[] {
  const model = models[id];
  if (model === undefined) return [`${id} 不在目录里`];
  const problems: string[] = [];
  if (model.status === 'deprecated') problems.push(`${id} 已被标为弃用`);
  const paid = (model.cost?.input ?? 0) > 0 || (model.cost?.output ?? 0) > 0;
  if (service.free === 'some' && paid) problems.push(`${id} 要收费（${priceOf(model)}）`);
  return problems;
}

function priceOf(model: CatalogueModel | undefined): string {
  const { input, output } = model?.cost ?? {};
  return input === undefined || output === undefined ? '没有价格' : `$${input} / $${output}`;
}
