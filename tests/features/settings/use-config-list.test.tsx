// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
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
  it('takes back a failure to read once a change brings the list (#74)', async () => {
    let list!: ConfigList<string>;
    const load = () => Promise.reject<ListView<string>>(new Error('后台还没就绪'));
    function Probe() {
      list = useConfigList(load, 'local:model-configs');
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(() => {
      root.render(<Probe />);
      return Promise.resolve();
    });
    expect(list.loadError).toBe('后台还没就绪');

    await act(() =>
      list.change(
        () => Promise.resolve({ ...EMPTY, items: ['一个模型'] }),
        () => '已添加',
      ),
    );

    expect(list.loadError).toBeNull();
    expect(list.view?.items).toEqual(['一个模型']);
    act(() => root.unmount());
  });
});
