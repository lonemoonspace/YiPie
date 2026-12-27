import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import type { StorageKey } from '@/contract/storage';
import { readQuarantine } from '@/platform/storage/quarantine';
import { createRepo, ReadOnlyRecordError, type RecordDefinition } from '@/platform/storage/repo';
import { createQueue } from '@/platform/storage/tx';
import { createMemoryStore } from '../../helpers/memory-store';

const KEY: StorageKey = 'local:sample';

const Sample = z.looseObject({
  count: z._default(z.int(), 0),
  label: z._default(z.string(), 'none'),
});
type Sample = z.infer<typeof Sample>;

const definition: RecordDefinition<Sample> = {
  key: KEY,
  version: 2,
  schema: Sample,
  defaults: () => ({ count: 0, label: 'none' }),
  // Version 1 stored the count under `total`.
  upgrade: (data) => {
    const { total, ...rest } = data as { total?: number };
    return { ...rest, count: total ?? 0 };
  },
};

function setup(initial?: unknown) {
  const store = createMemoryStore(initial === undefined ? {} : { [KEY]: initial });
  return { store, repo: createRepo(store, createQueue(), definition) };
}

describe('repo reads', () => {
  it('reports a missing key as missing, with fresh defaults', async () => {
    const { repo } = setup();
    const first = await repo.read();
    const second = await repo.read();

    expect(first).toEqual({ status: 'missing', value: { count: 0, label: 'none' } });
    expect(first.value).not.toBe(second.value);
  });

  it('reads back what it wrote', async () => {
    const { repo, store } = setup();
    await repo.update(() => ({ count: 3, label: 'three' }));

    expect(store.dump()[KEY]).toEqual({ version: 2, data: { count: 3, label: 'three' } });
    expect(await repo.read()).toEqual({ status: 'ok', value: { count: 3, label: 'three' } });
  });

  it('flags a value that is not an envelope as invalid instead of missing', async () => {
    const { repo } = setup('just a string');
    const result = await repo.read();

    expect(result.status).toBe('invalid');
    if (result.status !== 'invalid') return;
    expect(result.reason).toBe('malformed-envelope');
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.raw).toBe('just a string');
    expect(result.value).toEqual({ count: 0, label: 'none' });
  });

  it('flags data that fails the schema, naming the field', async () => {
    const { repo } = setup({ version: 2, data: { count: 'many' } });
    const result = await repo.read();

    expect(result.status).toBe('invalid');
    if (result.status !== 'invalid') return;
    expect(result.reason).toBe('schema-mismatch');
    expect(result.issues).toEqual(['count: expected number']);
  });

  it('fills defaults for fields added later and keeps fields it does not know', async () => {
    const { repo } = setup({ version: 2, data: { count: 5, futureField: true } });

    expect(await repo.read()).toEqual({
      status: 'ok',
      value: { count: 5, label: 'none', futureField: true },
    });
  });

  it('upgrades older versions on read, and the upgrade is idempotent once written back', async () => {
    const { repo, store } = setup({ version: 1, data: { total: 7, label: 'old' } });

    const upgraded = await repo.read();
    expect(upgraded).toEqual({ status: 'ok', value: { count: 7, label: 'old' } });
    // Nothing is written until the next update.
    expect(store.dump()[KEY]).toEqual({ version: 1, data: { total: 7, label: 'old' } });

    await repo.update((current) => current);
    expect(store.dump()[KEY]).toEqual({ version: 2, data: { count: 7, label: 'old' } });
    expect(await repo.read()).toEqual(upgraded);
  });

  it('treats an older version without an upgrade path as invalid', async () => {
    const store = createMemoryStore({ [KEY]: { version: 1, data: { count: 1 } } });
    const repo = createRepo(store, createQueue(), { ...definition, upgrade: undefined });

    const result = await repo.read();
    expect(result.status === 'invalid' && result.reason).toBe('schema-mismatch');
  });
});

describe('repo writes', () => {
  it('refuses to overwrite data written by a newer version', async () => {
    const newer = { version: 3, data: { count: 9, label: 'from the future' } };
    const { repo, store } = setup(newer);

    const read = await repo.read();
    expect(read.status === 'invalid' && read.readOnly).toBe(true);
    // Still shows the newer data when this version can parse it.
    expect(read.value).toEqual({ count: 9, label: 'from the future' });

    await expect(repo.update(() => ({ count: 0, label: 'x' }))).rejects.toBeInstanceOf(
      ReadOnlyRecordError,
    );
    expect(store.dump()[KEY]).toEqual(newer);
  });

  it('backs up an unreadable value before replacing it', async () => {
    const broken = { version: 2, data: { count: 'many' } };
    const { repo, store } = setup(broken);

    const result = await repo.update((current) => ({ ...current, label: 'fixed' }));

    expect(result).toEqual({ value: { count: 0, label: 'fixed' }, quarantined: true });
    const backups = await readQuarantine(store, KEY);
    expect(backups).toHaveLength(1);
    expect(backups[0]?.raw).toEqual(broken);
  });

  it('adds no backup when a change to an unreadable value is rejected (#53)', async () => {
    const broken = { version: 2, data: { count: 'many' } };
    const { repo, store } = setup(broken);

    for (let i = 0; i < 4; i += 1) {
      await expect(
        repo.update(() => {
          throw new Error('not found');
        }),
      ).rejects.toThrow('not found');
      await expect(repo.update(() => ({ count: 1.5, label: 'x' }))).rejects.toThrow();
    }

    expect(store.dump()[KEY]).toEqual(broken);
    expect(await readQuarantine(store, KEY)).toEqual([]);

    await repo.update((current) => ({ ...current, label: 'fixed' }));
    const backups = await readQuarantine(store, KEY);
    expect(backups).toHaveLength(1);
    expect(backups[0]?.raw).toEqual(broken);
  });

  it('does not back anything up when the stored value was fine', async () => {
    const { repo, store } = setup({ version: 2, data: { count: 1, label: 'ok' } });

    const result = await repo.update((current) => ({ ...current, count: 2 }));

    expect(result.quarantined).toBe(false);
    expect(await readQuarantine(store, KEY)).toEqual([]);
  });

  it('rejects a change that would store an invalid value, leaving storage untouched', async () => {
    const stored = { version: 2, data: { count: 1, label: 'ok' } };
    const { repo, store } = setup(stored);

    await expect(repo.update(() => ({ count: 1.5, label: 'ok' }))).rejects.toThrow();
    expect(store.dump()[KEY]).toEqual(stored);
  });

  it('changes two records in one queued task, before any write queued meanwhile', async () => {
    const store = createMemoryStore();
    const writes: string[] = [];
    const logging = {
      ...store,
      set: async (key: StorageKey, value: unknown) => {
        await store.set(key, value);
        writes.push(`${key}=${(value as { data: Sample }).data.label}`);
      },
    };
    const queue = createQueue();
    const first = createRepo(logging, queue, definition);
    const second = createRepo(logging, queue, { ...definition, key: 'local:other' });

    const together = queue(async () => {
      await first.updateUnqueued((current) => ({ ...current, label: 'one' }));
      await second.updateUnqueued((current) => ({ ...current, label: 'two' }));
    });
    const meanwhile = first.update((current) => ({ ...current, label: 'three' }));
    await Promise.all([together, meanwhile]);

    expect(writes).toEqual(['local:sample=one', 'local:other=two', 'local:sample=three']);
  });
});

describe('repo removal', () => {
  it('deletes the record, and a missing one is fine', async () => {
    const { repo, store } = setup({ version: 2, data: { count: 1, label: 'one' } });

    await repo.removeUnqueued();
    await repo.removeUnqueued();

    expect(store.dump()).toEqual({});
    expect((await repo.read()).status).toBe('missing');
  });

  it('refuses to delete data written by a newer version', async () => {
    const newer = { version: 3, data: { count: 1 } };
    const { repo, store } = setup(newer);

    await expect(repo.removeUnqueued()).rejects.toBeInstanceOf(ReadOnlyRecordError);
    expect(store.dump()[KEY]).toEqual(newer);
  });
});
