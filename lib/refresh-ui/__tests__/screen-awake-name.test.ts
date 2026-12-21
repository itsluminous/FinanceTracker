import { vi } from 'vitest';

const mockRegisterPlugin = vi.hoisted(() => vi.fn((name: string) => ({ name, setKeepScreenOn: async () => undefined })));
vi.mock('@capacitor/core', () => ({ registerPlugin: (name: string) => mockRegisterPlugin(name) }));

import { getScreenAwakePlugin } from '../screen-awake';

describe('getScreenAwakePlugin', () => {
  it('registers the plugin once, by the name of the native one (ScreenAwakePlugin.java)', () => {
    expect(mockRegisterPlugin).not.toHaveBeenCalled();
    const p = getScreenAwakePlugin();
    expect(getScreenAwakePlugin()).toBe(p);
    expect(mockRegisterPlugin).toHaveBeenCalledTimes(1);
    expect(mockRegisterPlugin).toHaveBeenCalledWith('ScreenAwake');
  });
});
