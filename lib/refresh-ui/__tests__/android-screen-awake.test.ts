/**
 * kupraki: "while automation is running, the screen should not turn off". The
 * Android platform gives the refresh controller a keep-screen-on hold through
 * the app's ScreenAwake plugin (ScreenAwakePlugin.java), as BankrollTracker does.
 */
import { createAndroidRefreshPlatform } from '../android-platform';
import type { BankWebViewPlugin } from '@/lib/refresh/hosts';

describe('the Android platform', () => {
  it('holds the screen on through the ScreenAwake plugin', () => {
    const calls: boolean[] = [];
    const screenAwake = {
      setKeepScreenOn: async ({ on }: { on: boolean }) => {
        calls.push(on);
      },
    };
    const platform = createAndroidRefreshPlatform({ plugin: {} as BankWebViewPlugin, screenAwake });
    expect(typeof platform.holdScreenOn).toBe('function');
    const release = platform.holdScreenOn!();
    expect(calls).toEqual([true]);
    release();
    release();
    expect(calls).toEqual([true, false]);
  });
});
