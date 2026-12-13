/**
 * The app lock's pure parts: the stored setting, the wall-clock state machine,
 * and the two authenticators. Every unclear answer must keep the lock.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialState, isLocked, reduce } from '@/lib/app-lock/machine';
import { APP_LOCK_STORAGE_KEY, DEFAULT_SETTINGS, lockActive, readSettings, writeSettings } from '@/lib/app-lock/settings';
import { webAuthenticator, type WebAuthnEnv } from '@/lib/app-lock/web-authenticator';

const store = (value: string | null) => ({ getItem: (k: string) => (k === APP_LOCK_STORAGE_KEY ? value : null) });

describe('app lock setting', () => {
  it('is off by default, with 5 minutes and the desktop switch off', () => {
    expect(readSettings(store(null))).toEqual({ enabled: false, timeoutMs: 300_000, desktop: false });
    expect(DEFAULT_SETTINGS.desktop).toBe(false);
  });

  it.each([
    ['not JSON', '{'],
    ['a number', '5'],
    ['null', 'null'],
    ['enabled not a boolean', JSON.stringify({ enabled: 'yes', desktop: false, timeoutMs: 0 })],
    ['desktop missing', JSON.stringify({ enabled: false, timeoutMs: 0 })],
  ])('reads %s as on, on both platforms', (_name, raw) => {
    const s = readSettings(store(raw));
    expect(lockActive(s, true)).toBe(true);
    expect(lockActive(s, false)).toBe(true);
  });

  it('reads a storage that throws as on', () => {
    const s = readSettings({
      getItem: () => {
        throw new Error('blocked');
      },
    });
    expect(lockActive(s, true) && lockActive(s, false)).toBe(true);
  });

  it('keeps only the four timeouts, and the Android and browser switches apart', () => {
    for (const ms of [0, 60_000, 300_000, 900_000]) {
      expect(readSettings(store(JSON.stringify({ enabled: true, desktop: false, timeoutMs: ms }))).timeoutMs).toBe(ms);
    }
    expect(readSettings(store(JSON.stringify({ enabled: true, desktop: false, timeoutMs: 7 }))).timeoutMs).toBe(300_000);
    const android = { enabled: true, desktop: false, timeoutMs: 0 };
    expect(lockActive(android, true)).toBe(true);
    expect(lockActive(android, false)).toBe(false);
  });

  it('reports a write that fails', () => {
    const throwing = {
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(writeSettings(throwing, DEFAULT_SETTINGS)).toBe(false);
    expect(writeSettings(null, DEFAULT_SETTINGS)).toBe(false);
  });
});

describe('app lock machine (wall clock)', () => {
  it('starts locked when on, and unlocks only on a passed prompt', () => {
    let s = initialState(true);
    expect(isLocked(s)).toBe(true);
    s = reduce(s, { type: 'hidden', now: 0 });
    s = reduce(s, { type: 'shown', now: 10_000_000, timeoutMs: 300_000, refreshBusy: false });
    expect(isLocked(s)).toBe(true);
    s = reduce(s, { type: 'unlocked' });
    expect(isLocked(s)).toBe(false);
  });

  it('locks when the time away reaches the timeout, and not before', () => {
    const open = reduce(initialState(true), { type: 'unlocked' });
    const away = reduce(open, { type: 'hidden', now: 1_000 });
    expect(isLocked(reduce(away, { type: 'shown', now: 1_000 + 299_999, timeoutMs: 300_000, refreshBusy: false }))).toBe(false);
    expect(isLocked(reduce(away, { type: 'shown', now: 1_000 + 300_000, timeoutMs: 300_000, refreshBusy: false }))).toBe(true);
    // Immediately: any return locks.
    expect(isLocked(reduce(away, { type: 'shown', now: 1_000, timeoutMs: 0, refreshBusy: false }))).toBe(true);
  });

  it('locks when the clock went backwards', () => {
    const away = reduce(reduce(initialState(true), { type: 'unlocked' }), { type: 'hidden', now: 10_000 });
    expect(isLocked(reduce(away, { type: 'shown', now: 9_000, timeoutMs: 900_000, refreshBusy: false }))).toBe(true);
  });

  it('counts from the first hide, and a lock-now from a user change locks', () => {
    let s = reduce(initialState(true), { type: 'unlocked' });
    s = reduce(s, { type: 'hidden', now: 0 });
    s = reduce(s, { type: 'hidden', now: 250_000 });
    expect(isLocked(reduce(s, { type: 'shown', now: 300_000, timeoutMs: 300_000, refreshBusy: false }))).toBe(true);
    expect(isLocked(reduce(reduce(initialState(true), { type: 'unlocked' }), { type: 'lock-now' }))).toBe(true);
    expect(reduce(initialState(false), { type: 'lock-now' })).toEqual({ status: 'disabled' });
  });
});

function env(create: () => Promise<unknown>, available = true): WebAuthnEnv {
  return {
    isSecureContext: true,
    PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => available },
    credentials: { create: create as unknown as (o: CredentialCreationOptions) => Promise<Credential | null> },
    getRandomValues: (a) => a,
  };
}
function cred(flags: number) {
  const data = new Uint8Array(37);
  data[32] = flags;
  return { type: 'public-key', response: { getAuthenticatorData: () => data.buffer } };
}
const TEXT = { title: 't', subtitle: 's' };

describe('web authenticator', () => {
  it('unlocks only on a credential whose user verified bit is set', async () => {
    expect(await webAuthenticator(() => env(async () => cred(0x05))).authenticate(TEXT)).toEqual({ ok: true });
    expect(await webAuthenticator(() => env(async () => cred(0x01))).authenticate(TEXT)).toEqual({ ok: false, reason: 'ERROR' });
  });

  it.each([
    ['a cancel', async () => Promise.reject(new DOMException('no', 'NotAllowedError')), 'CANCELLED'],
    ['another error', async () => Promise.reject(new Error('x')), 'ERROR'],
    ['null', async () => null, 'ERROR'],
    ['no authenticator data', async () => ({ type: 'public-key', response: {} }), 'ERROR'],
    ['a throwing getter', async () => ({ type: 'public-key', response: { getAuthenticatorData: () => { throw new Error('x'); } } }), 'ERROR'],
    ['short data', async () => ({ type: 'public-key', response: { getAuthenticatorData: () => new Uint8Array(10).buffer } }), 'ERROR'],
    ['a password credential', async () => ({ type: 'password' }), 'ERROR'],
  ])('keeps the lock on %s', async (_name, create, reason) => {
    expect(await webAuthenticator(() => env(create)).authenticate(TEXT)).toEqual({ ok: false, reason });
  });

  it('is unavailable without a secure context or a platform authenticator', async () => {
    expect((await webAuthenticator(() => ({ ...env(async () => null), isSecureContext: false })).isAvailable()).available).toBe(false);
    expect((await webAuthenticator(() => env(async () => null, false)).isAvailable()).available).toBe(false);
    expect((await webAuthenticator(() => null).isAvailable()).available).toBe(false);
    expect(await webAuthenticator(() => null).authenticate(TEXT)).toEqual({ ok: false, reason: 'ERROR' });
  });
});

describe('native authenticator over the pf-android bridge', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@/lib/native/app-lock');
  });

  it.each([
    [{ ok: true }, { ok: true }],
    [{ ok: false, code: 'CANCELLED' }, { ok: false, reason: 'CANCELLED' }],
    [{ ok: false, code: 'LOCKOUT' }, { ok: false, reason: 'LOCKOUT' }],
    [{ ok: false, code: 'NO_SCREEN_LOCK' }, { ok: false, reason: 'NO_SCREEN_LOCK' }],
    [{ ok: false, code: 'NOT_NATIVE' }, { ok: false, reason: 'ERROR' }],
    [{ ok: false, code: 'BAD_ARGUMENT' }, { ok: false, reason: 'ERROR' }],
    [{ ok: 'true' }, { ok: false, reason: 'ERROR' }],
    [null, { ok: false, reason: 'ERROR' }],
  ])('maps the bridge answer %j to %j', async (answer, expected) => {
    vi.doMock('@/lib/native/app-lock', () => ({
      authenticateWithPhone: async () => answer,
      nativeAppLockAvailability: async () => ({ available: true }),
      setSecureWindow: async () => true,
    }));
    const { nativeAuthenticator } = await import('@/lib/app-lock/authenticator');
    expect(await nativeAuthenticator.authenticate(TEXT)).toEqual(expected);
  });

  it('keeps the lock when the bridge throws, and reports a failed FLAG_SECURE write', async () => {
    vi.doMock('@/lib/native/app-lock', () => ({
      authenticateWithPhone: async () => {
        throw new Error('bridge');
      },
      nativeAppLockAvailability: async () => {
        throw new Error('bridge');
      },
      setSecureWindow: async () => false,
    }));
    const { nativeAuthenticator } = await import('@/lib/app-lock/authenticator');
    expect(await nativeAuthenticator.authenticate(TEXT)).toEqual({ ok: false, reason: 'ERROR' });
    expect(await nativeAuthenticator.isAvailable()).toEqual({ available: false, reason: 'UNSUPPORTED' });
    expect(await nativeAuthenticator.setSecureWindow(true)).toBe(false);
  });
});
