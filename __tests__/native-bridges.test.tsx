/**
 * The native bridges for the app lock, the theme and Settings Back. The Capacitor plugins are
 * faked: these tests pin what the page believes for every answer the phone can give.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const state = vi.hoisted(() => ({
  native: true,
  platform: 'android',
  calls: [] as Array<[string, string, unknown]>,
  answers: {} as Record<string, () => Promise<unknown>>,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => state.native,
    getPlatform: () => state.platform,
  },
  registerPlugin: (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, method: string) => (options: unknown) => {
          state.calls.push([name, method, options]);
          const answer = state.answers[`${name}.${method}`];
          return answer ? answer() : Promise.resolve(undefined);
        },
      },
    ),
}));

vi.mock('next-themes', () => ({ useTheme: () => ({ theme: themeValue.current }) }));
const themeValue = vi.hoisted(() => ({ current: undefined as string | undefined }));

import {
  authenticateWithPhone,
  hasNativeAppLock,
  nativeAppLockAvailability,
  setSecureWindow,
} from '@/lib/native/app-lock';
import { setNativeThemeMode, toNativeThemeMode } from '@/lib/native/app-theme';
import { SETTINGS_BACK_HOOK, setSettingsBackHandler } from '@/lib/native/settings-back';
import { NativeThemeSync } from '@/components/native-theme-sync';

const reject = (code: unknown) => () => Promise.reject(Object.assign(new Error(String(code)), { code }));

beforeEach(() => {
  state.native = true;
  state.platform = 'android';
  state.calls = [];
  state.answers = {};
  themeValue.current = undefined;
});

describe('app lock bridge', () => {
  it('unlocks only on a plugin answer of exactly ok: true', async () => {
    state.answers['AppLock.authenticate'] = () => Promise.resolve({ ok: true });
    expect(await authenticateWithPhone('Unlock')).toEqual({ ok: true });

    for (const answer of [undefined, null, {}, { ok: 'true' }, { ok: 1 }, { ok: false }, 'ok']) {
      state.answers['AppLock.authenticate'] = () => Promise.resolve(answer);
      expect(await authenticateWithPhone('Unlock')).toEqual({ ok: false, code: 'ERROR' });
    }
  });

  it('stays locked on every rejection, keeping only the known codes', async () => {
    for (const code of ['CANCELLED', 'LOCKOUT', 'NO_SCREEN_LOCK', 'BAD_ARGUMENT']) {
      state.answers['AppLock.authenticate'] = reject(code);
      expect(await authenticateWithPhone('Unlock')).toEqual({ ok: false, code });
    }
    for (const code of ['ERROR', 'UNIMPLEMENTED', 'ok', undefined, 42]) {
      state.answers['AppLock.authenticate'] = reject(code);
      expect(await authenticateWithPhone('Unlock')).toEqual({ ok: false, code: 'ERROR' });
    }
    state.answers['AppLock.authenticate'] = () => Promise.reject(null);
    expect(await authenticateWithPhone('Unlock')).toEqual({ ok: false, code: 'ERROR' });
  });

  it('refuses without asking the phone off Android or with no title', async () => {
    expect(await authenticateWithPhone('  ')).toEqual({ ok: false, code: 'BAD_ARGUMENT' });
    state.native = false;
    expect(await authenticateWithPhone('Unlock')).toEqual({ ok: false, code: 'NOT_NATIVE' });
    state.native = true;
    state.platform = 'ios';
    expect(hasNativeAppLock()).toBe(false);
    expect(await authenticateWithPhone('Unlock')).toEqual({ ok: false, code: 'NOT_NATIVE' });
    expect(state.calls).toEqual([]);
  });

  it('passes the title and subtitle through', async () => {
    state.answers['AppLock.authenticate'] = () => Promise.resolve({ ok: true });
    await authenticateWithPhone('Unlock', 'Use your screen lock');
    await authenticateWithPhone('Unlock');
    expect(state.calls).toEqual([
      ['AppLock', 'authenticate', { title: 'Unlock', subtitle: 'Use your screen lock' }],
      ['AppLock', 'authenticate', { title: 'Unlock' }],
    ]);
  });

  it('reports availability, and counts an error or odd answer as unsupported', async () => {
    state.answers['AppLock.isAvailable'] = () => Promise.resolve({ available: true });
    expect(await nativeAppLockAvailability()).toEqual({ available: true });
    state.answers['AppLock.isAvailable'] = () => Promise.resolve({ available: false, reason: 'NO_SCREEN_LOCK' });
    expect(await nativeAppLockAvailability()).toEqual({ available: false, reason: 'NO_SCREEN_LOCK' });
    state.answers['AppLock.isAvailable'] = () => Promise.resolve({ available: 'yes', reason: 'X' });
    expect(await nativeAppLockAvailability()).toEqual({ available: false, reason: 'UNSUPPORTED' });
    state.answers['AppLock.isAvailable'] = reject('ERROR');
    expect(await nativeAppLockAvailability()).toEqual({ available: false, reason: 'UNSUPPORTED' });
    state.native = false;
    expect(await nativeAppLockAvailability()).toEqual({ available: false, reason: 'NOT_NATIVE' });
  });

  it('sets the secure window and reports whether the phone confirmed it', async () => {
    expect(await setSecureWindow(true)).toBe(true);
    expect(state.calls).toEqual([['AppLock', 'setSecureWindow', { enabled: true }]]);
    state.answers['AppLock.setSecureWindow'] = reject('ERROR');
    expect(await setSecureWindow(false)).toBe(false);
    state.native = false;
    expect(await setSecureWindow(true)).toBe(false);
  });
});

describe('theme bridge', () => {
  it('maps the next-themes value to a plugin mode', () => {
    expect(toNativeThemeMode('light')).toBe('light');
    expect(toNativeThemeMode('dark')).toBe('dark');
    for (const v of ['system', undefined, null, '', 'blue']) expect(toNativeThemeMode(v)).toBe('system');
  });

  it('calls the plugin only on Android', async () => {
    expect(await setNativeThemeMode('dark')).toBe(true);
    state.answers['AppTheme.setMode'] = reject('CLOSED');
    expect(await setNativeThemeMode('light')).toBe(false);
    state.native = false;
    expect(await setNativeThemeMode('light')).toBe(false);
    expect(state.calls).toEqual([
      ['AppTheme', 'setMode', { mode: 'dark' }],
      ['AppTheme', 'setMode', { mode: 'light' }],
    ]);
  });

  it('NativeThemeSync sends the picked theme, and waits until there is one', () => {
    const { rerender } = render(<NativeThemeSync />);
    expect(state.calls).toEqual([]);
    themeValue.current = 'dark';
    rerender(<NativeThemeSync />);
    expect(state.calls).toEqual([['AppTheme', 'setMode', { mode: 'dark' }]]);
  });
});

describe('settings back hook', () => {
  it('answers closed, pass or back, and back when the handler throws or says anything else', () => {
    const w = {} as Window & Record<string, () => string>;
    let answer: unknown = 'closed';
    const remove = setSettingsBackHandler(() => {
      if (answer === 'throw') throw new Error('x');
      return answer as 'closed';
    }, w);
    expect(w[SETTINGS_BACK_HOOK]()).toBe('closed');
    answer = 'pass';
    expect(w[SETTINGS_BACK_HOOK]()).toBe('pass');
    answer = 'other';
    expect(w[SETTINGS_BACK_HOOK]()).toBe('back');
    answer = 'throw';
    expect(w[SETTINGS_BACK_HOOK]()).toBe('back');
    remove();
    expect(w[SETTINGS_BACK_HOOK]).toBeUndefined();
  });

  it('removing an old handler leaves a newer one in place', () => {
    const w = {} as Window & Record<string, () => string>;
    const removeOld = setSettingsBackHandler(() => 'closed', w);
    setSettingsBackHandler(() => 'pass', w);
    removeOld();
    expect(w[SETTINGS_BACK_HOOK]()).toBe('pass');
  });

  it('uses the name BackNavigation.java asks for', () => {
    const java = readFileSync(
      path.resolve(__dirname, '../android/app/src/main/java/com/itsluminous/personalfinance/navigation/BackNavigation.java'),
      'utf8',
    );
    expect(java).toContain(`window.${SETTINGS_BACK_HOOK}`);
  });
});
