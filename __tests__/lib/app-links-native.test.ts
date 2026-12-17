import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  native: false,
  platform: 'web',
  available: true,
  url: null as unknown,
  fail: false,
  listeners: [] as Array<() => void>,
  removed: 0,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => state.native,
    getPlatform: () => state.platform,
    isPluginAvailable: () => state.available,
  },
  registerPlugin: () => ({
    takePending: () => (state.fail ? Promise.reject(new Error('CLOSED')) : Promise.resolve({ url: state.url })),
    addListener: (_event: string, fn: () => void) => {
      state.listeners.push(fn);
      return Promise.resolve({ remove: async () => void state.removed++ });
    },
  }),
}));

import { onAppLink, takePendingAppLink } from '@/lib/native/app-links';

beforeEach(() => {
  Object.assign(state, { native: true, platform: 'android', available: true, url: null, fail: false, listeners: [], removed: 0 });
});

describe('takePendingAppLink', () => {
  it('returns the waiting link in the Android app', async () => {
    state.url = 'https://the-finance-tracker-app.vercel.app/day-wise?date=2026-12-12';
    await expect(takePendingAppLink()).resolves.toBe(state.url);
  });

  it('returns null with no link, a non-string, an error, or off Android', async () => {
    await expect(takePendingAppLink()).resolves.toBeNull();
    state.url = 42;
    await expect(takePendingAppLink()).resolves.toBeNull();
    state.fail = true;
    await expect(takePendingAppLink()).resolves.toBeNull();
    state.fail = false;
    state.url = 'https://x';
    state.native = false;
    state.platform = 'web';
    await expect(takePendingAppLink()).resolves.toBeNull();
    state.native = true;
    state.platform = 'android';
    state.available = false;
    await expect(takePendingAppLink()).resolves.toBeNull();
  });
});

describe('onAppLink', () => {
  it('listens in the app and stops when asked', async () => {
    const fn = vi.fn();
    const stop = onAppLink(fn);
    await Promise.resolve();
    state.listeners.forEach((l) => l());
    expect(fn).toHaveBeenCalledTimes(1);
    stop();
    expect(state.removed).toBe(1);
  });

  it('removes a listener that arrives after stop', async () => {
    const stop = onAppLink(() => {});
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(state.removed).toBe(1);
  });

  it('does nothing off Android', () => {
    state.native = false;
    onAppLink(() => {})();
    expect(state.listeners).toHaveLength(0);
  });
});
