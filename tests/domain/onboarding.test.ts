import { describe, expect, it } from 'vitest';
import { normalizeBaseURL } from '@/domain/url';
import {
  FREE_SERVICES,
  KEY_SERVICES,
  LOCAL_SERVERS,
  chatModels,
  pickModel,
} from '@/domain/onboarding';
import { parseWelcomeHash, welcomeHash } from '@/domain/welcome-hash';

describe('the first-run lists', () => {
  it('give every service a usable address, a key page and a model to fall back on', () => {
    for (const service of [...KEY_SERVICES, ...FREE_SERVICES]) {
      expect(normalizeBaseURL(service.baseURL), service.id).toEqual({
        ok: true,
        value: service.baseURL,
      });
      expect(service.keyURL, service.id).toMatch(/^https:\/\//);
      expect(service.model, service.id).not.toBe('');
      expect(service.families.length, service.id).toBeGreaterThan(0);
    }
    const ids = [...KEY_SERVICES, ...FREE_SERVICES].map((service) => service.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('look for local servers on this machine only', () => {
    for (const server of LOCAL_SERVERS) {
      expect(new URL(server.baseURL).hostname).toBe('localhost');
    }
  });
});

describe('pickModel', () => {
  const paid = { families: ['gpt-*-luna', 'gpt-*-mini'] };

  it('takes the first family the service lists, whatever the order of the list', () => {
    expect(pickModel(['gpt-6.3-astra', 'gpt-5.4-mini', 'gpt-6-luna'], paid)).toBe('gpt-6-luna');
    expect(pickModel(['gpt-6.3-astra', 'gpt-5.4-mini'], paid)).toBe('gpt-5.4-mini');
  });

  it('takes the newest version of a family, comparing numbers and not letters', () => {
    expect(pickModel(['gpt-5.6-luna', 'gpt-6-luna', 'gpt-5.10-luna'], paid)).toBe('gpt-6-luna');
    expect(pickModel(['gpt-5.9-luna', 'gpt-5.10-luna'], paid)).toBe('gpt-5.10-luna');
    expect(pickModel(['kimi-k3', 'kimi-k3.1'], { families: ['kimi-k*'] })).toBe('kimi-k3.1');
    // The version counts before the size.
    const sized = { families: ['Qwen/Qwen*-*B'] };
    expect(pickModel(['Qwen/Qwen3-32B', 'Qwen/Qwen3.8-9B', 'Qwen/Qwen3.8-27B'], sized)).toBe(
      'Qwen/Qwen3.8-27B',
    );
  });

  it('takes no variant of a family for another job, and no name that only looks like it', () => {
    const list = ['gpt-6-luna-healthcare', 'gpt-6-luna-pro', 'gpt-4o-mini', 'my-gpt-6-luna'];
    expect(pickModel(list, paid)).toBeNull();
  });

  it('matches a family behind a prefix the service adds, in any case', () => {
    expect(
      pickModel(['models/gemini-3.5-flash-lite', 'models/gemini-3.8-flash'], {
        families: ['gemini-*-flash'],
        free: 'all',
      }),
    ).toBe('models/gemini-3.8-flash');
    expect(pickModel(['zai-org/GLM-5.3-Flash'], { families: ['glm-*-flash'] })).toBe(
      'zai-org/GLM-5.3-Flash',
    );
  });

  it('leaves the choice to the user where a paid service lists no known family', () => {
    expect(pickModel(['gpt-9-astra', 'gpt-9-nova'], paid)).toBeNull();
  });

  it('takes the first general chat model where every model is free', () => {
    const free = { families: ['gone-*'], free: 'all' } as const;
    expect(
      pickModel(['whisper-large-v3', 'llama-prompt-guard-2', 'some-coder', 'some-chat'], free),
    ).toBe('some-chat');
  });

  it('stays with the free models where only some are', () => {
    const openrouter = { families: ['z-ai/glm-*:free'], free: 'some' } as const;
    expect(pickModel(['z-ai/glm-5.3', 'a/x:free', 'z-ai/glm-5.3:free'], openrouter)).toBe(
      'z-ai/glm-5.3:free',
    );
    expect(pickModel(['a/paid', 'a/decider:free', 'a/x:free'], openrouter)).toBe('a/x:free');
    expect(pickModel(['a/paid'], openrouter)).toBeNull();
    const zhipu = { families: ['glm-4.*-flash'], free: 'some' } as const;
    expect(pickModel(['glm-5.3-flash', 'glm-4.7-flash', 'glm-4.7'], zhipu)).toBe('glm-4.7-flash');
    expect(pickModel(['glm-5.3-flash', 'glm-4.7'], zhipu)).toBeNull();
  });

  it("tries the known families on an address of the user's own, then its first general model", () => {
    expect(pickModel(['team/glm-5.3', 'team/glm-5.3-flash'], null)).toBe('team/glm-5.3-flash');
    // Also those named under a free service only.
    expect(pickModel(['gemini-2.5-flash', 'gemini-3.8-flash'], null)).toBe('gemini-3.8-flash');
    expect(
      pickModel(
        ['text-embedding-3-small', 'whisper-1', 'dall-e-3', 'tts-1', 'codex', 'some-chat-model'],
        null,
      ),
    ).toBe('some-chat-model');
    // A server with a single model for another job: still better than none.
    expect(pickModel(['qwen3-coder'], null)).toBe('qwen3-coder');
  });

  it('is null for an empty list or one with no chat model', () => {
    expect(pickModel([], paid)).toBeNull();
    expect(pickModel(['bge-m3', 'text-embedding-v3'], null)).toBeNull();
  });
});

describe('chatModels', () => {
  it("lists the chat models each once, in the server's order", () => {
    expect(chatModels(['qwen2.5:7b', 'nomic-embed-text', 'llama3.2', 'qwen2.5:7b'])).toEqual([
      'qwen2.5:7b',
      'llama3.2',
    ]);
  });
});

describe('the first-run hash', () => {
  it('round-trips each path, and the page without one', () => {
    expect(parseWelcomeHash(welcomeHash())).toEqual({ path: null });
    for (const path of ['key', 'free', 'local'] as const) {
      expect(parseWelcomeHash(welcomeHash(path))).toEqual({ path });
    }
  });

  it('ignores an unknown path and any other hash', () => {
    expect(parseWelcomeHash('#welcome/nope')).toEqual({ path: null });
    expect(parseWelcomeHash('#model-heading')).toBeNull();
    expect(parseWelcomeHash('')).toBeNull();
  });
});
