import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { describeIssues } from '@/contract/issues';
import { ModelConfigDraft } from '@/contract/model-config';
import { RPC_METHODS } from '@/contract/rpc';

function issuesOf(schema: z.ZodMiniType, value: unknown): string[] {
  const parsed = schema.safeParse(value);
  if (parsed.success) throw new Error('The value was meant to be refused.');
  return describeIssues(parsed.error);
}

const model = { baseURL: 'https://api.example/v1', model: 'm' };

describe('describeIssues', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['a wrong type', { streamUsage: 'yes' }, 'streamUsage: expected boolean'],
    ['a field that is missing', { model: undefined }, 'model: expected string'],
    ['an address that is not http(s)', { baseURL: 'ftp://x' }, 'baseURL: not a valid url'],
    ['text that is too short', { model: ' ' }, 'model: expected at least 1 character'],
    ['a number out of range', { contextWindow: 0 }, 'contextWindow: expected more than 0'],
    ['a fraction', { contextWindow: 1.5 }, 'contextWindow: expected int'],
    [
      'a list that is too long',
      { menuModels: Array.from({ length: 51 }, (_, index) => `m${index}`) },
      'menuModels: expected at most 50 items',
    ],
    ['a field the contract does not know', { id: 'x' }, 'unknown field id'],
    ['more of them', { id: 'x', at: 1 }, 'unknown fields id, at'],
    [
      'a rule of our own, in its own words',
      { headers: { Cookie: 'a=b' } },
      'headers.Cookie: Browsers do not let extensions set the Cookie header.',
    ],
  ])('names the field and what it should be: %s', (_label, change, expected) => {
    expect(issuesOf(ModelConfigDraft, { ...model, ...change })).toEqual([expected]);
  });

  it('lists the values a choice may have', () => {
    expect(issuesOf(RPC_METHODS['settings.patch'].input, { theme: 'neon' })).toEqual([
      'theme: expected system | light | dark',
    ]);
    expect(
      issuesOf(RPC_METHODS['snapshot.save'].input, { messages: [{ role: 'system' }], revision: 1 }),
    ).toEqual(['messages.0.role: expected user | assistant']);
  });

  it('says so when none of several forms fits', () => {
    const none = ['matches none of the expected forms'];
    expect(issuesOf(z.union([z.string(), z.number()]), true)).toEqual(none);
    // Told apart by a field that has no value to offer.
    const code = 'invalid_union' as const;
    const issue = { code, errors: [], options: [], path: [], message: '' };
    expect(describeIssues({ issues: [issue] })).toEqual(none);
  });

  it('gives one line per issue, and never the value', () => {
    const issues = issuesOf(ModelConfigDraft, { ...model, apiKey: 42, headers: { 'X-Key': 7 } });

    expect(issues).toEqual(['apiKey: expected string', 'headers.X-Key: expected string']);
    expect(issues.join()).not.toMatch(/42|7/);
  });
});
