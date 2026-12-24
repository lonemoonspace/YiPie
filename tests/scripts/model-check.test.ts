import { describe, expect, it } from 'vitest';
import type { StartService } from '@/domain/onboarding';
import { FREE_SERVICES, KEY_SERVICES } from '@/domain/onboarding';
import { checkStartModels, type CatalogueModel } from '../../scripts/lib/model-check';

const service: StartService = {
  id: 'openai',
  name: 'OpenAI',
  baseURL: 'https://api.openai.com/v1',
  keyURL: 'https://platform.openai.com/api-keys',
  model: 'gpt-6-luna',
  families: ['gpt-*-luna', 'gpt-*-mini'],
};

const check = (models: Record<string, CatalogueModel>, over: Partial<StartService> = {}) =>
  checkStartModels([{ ...service, ...over }], { openai: { models } })[0];

describe('checkStartModels', () => {
  it('passes a model in service, and says what the page would choose and its price', () => {
    expect(check({ 'gpt-6-luna': { cost: { input: 0.1, output: 0.5 } } })).toEqual({
      service: 'openai',
      picked: 'gpt-6-luna',
      price: '$0.1 / $0.5',
      problems: [],
    });
  });

  it('reports a model that has left the catalogue, is on its way out or not finished', () => {
    expect(check({ 'gpt-7-luna': {} })?.problems).toEqual(['gpt-6-luna 不在目录里']);
    expect(check({ 'gpt-6-luna': { status: 'deprecated' } })?.problems).toEqual([
      'gpt-6-luna 已被标为弃用',
    ]);
    expect(check({ 'gpt-6-luna': { status: 'beta' } })?.problems).toEqual([
      'gpt-6-luna 还在 beta 阶段',
    ]);
  });

  it('reports a list nothing can be chosen from', () => {
    const result = check({ 'gpt-9-astra': {} });
    expect(result?.picked).toBeNull();
    expect(result?.problems).toContain('从它的列表里一个也选不出来');
  });

  it('reports a choice outside the families, which the page makes once they are all gone', () => {
    const gone = { families: ['gpt-*-sol'], free: 'all' } as const;
    const result = check({ 'gpt-6-luna': {} }, gone);
    expect(result?.picked).toBe('gpt-6-luna');
    expect(result?.problems).toEqual(['families 里的系列都没有了，页面会退到 gpt-6-luna']);
  });

  it('reports a price where only some models are free', () => {
    const paid = { 'gpt-6-luna': { cost: { input: 0.1, output: 0.5 } } };
    expect(check(paid, { free: 'some' })?.problems).toEqual(['gpt-6-luna 要收费（$0.1 / $0.5）']);
    expect(check(paid, { free: 'all' })?.problems).toEqual([]);
  });

  it('knows the catalogue name of every service on the page', () => {
    const missing = checkStartModels([...KEY_SERVICES, ...FREE_SERVICES], {
      openai: { models: {} },
      deepseek: { models: {} },
      openrouter: { models: {} },
      'alibaba-cn': { models: {} },
      zhipuai: { models: {} },
      'moonshotai-cn': { models: {} },
      'siliconflow-cn': { models: {} },
      groq: { models: {} },
      google: { models: {} },
    }).filter(({ problems }) => problems.includes('目录里没有这个服务'));
    expect(missing).toEqual([]);
    expect(checkStartModels([service], {})[0]?.problems).toEqual(['目录里没有这个服务']);
  });
});
