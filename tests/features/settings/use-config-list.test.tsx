// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ListView } from '@/contract/rpc';
import { useConfigList, type ConfigList } from '@/features/settings/use-config-list';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EMPTY: ListView<string> = {
  items: [],
  defaultId: null,
  unrecognized: 0,
  status: 'ok',
  readOnly: false,
  quarantined: false,
  defaultFellBack: false,
  defaultUnreadable: false,
};

describe('useConfigList', () => {
  let list: ConfigList<string>;
  let root: Root;

  /** Shows a list that `load` reads. */
  const show = (load: () => Promise<ListView<string>>) => {
    function Probe() {
      list = useConfigList(load, 'local:model-configs');
      return null;
    }
    root = createRoot(document.createElement('div'));
    return act(() => {
      root.render(<Probe />);
      return Promise.resolve();
    });
  };
  afterEach(() => act(() => root.unmount()));

  it('takes back a failure to read once a change brings the list (#74)', async () => {
    await show(() => Promise.reject(new Error('后台还没就绪')));
    expect(list.loadError).toBe('后台还没就绪');

    await act(() =>
      list.change(
        () => Promise.resolve({ ...EMPTY, items: ['一个模型'] }),
        () => '已添加',
      ),
    );

    expect(list.loadError).toBeNull();
    expect(list.view?.items).toEqual(['一个模型']);
  });

  it('does not let a read from before a change take it back, and reads again (#74)', async () => {
    const reads: ((view: ListView<string>) => void)[] = [];
    await show(() => new Promise((resolve) => reads.push(resolve)));
    const answer = (index: number, items: string[]) =>
      act(() => {
        reads[index]?.({ ...EMPTY, items });
        return Promise.resolve();
      });

    await act(() =>
      list.change(
        () => Promise.resolve({ ...EMPTY, items: ['一个模型'] }),
        () => '已添加',
      ),
    );
    await answer(0, []);
    expect(list.view?.items).toEqual(['一个模型']);

    await answer(1, ['一个模型', '别处加的']);
    expect(list.view?.items).toEqual(['一个模型', '别处加的']);
    expect(reads).toHaveLength(2);
  });
});
