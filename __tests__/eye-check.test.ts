/** The eye's device check fails closed: only a passed check, or a desktop browser, reveals. */
import { describe, expect, it } from 'vitest';
import { verifyDeviceOwner, type RevealEnv } from '@/components/balance-visibility';
import type { AppLockAuthenticator, AuthResult, Availability } from '@/lib/app-lock/authenticator';

function auth(answer: () => Promise<AuthResult>, available: Availability = { available: true }): AppLockAuthenticator {
  return { isAvailable: async () => available, authenticate: answer, setSecureWindow: async () => true };
}
const never = auth(async () => {
  throw new Error('must not be called');
});
const env = (e: Partial<RevealEnv>): RevealEnv => ({ native: false, touch: false, phone: never, browser: never, ...e });

describe('eye device check', () => {
  it('reveals in the Android app only on the AppLock prompt passing', async () => {
    expect(await verifyDeviceOwner(env({ native: true, phone: auth(async () => ({ ok: true })) }))).toEqual({ ok: true });
  });

  it.each<[string, () => Promise<AuthResult>, string]>([
    ['a cancel', async () => ({ ok: false, reason: 'CANCELLED' }), 'cancelled'],
    ['a lockout', async () => ({ ok: false, reason: 'LOCKOUT' }), 'error'],
    ['no screen lock', async () => ({ ok: false, reason: 'NO_SCREEN_LOCK' }), 'no-check'],
    ['an error', async () => ({ ok: false, reason: 'ERROR' }), 'error'],
    ['a throw', async () => Promise.reject(new Error('x')), 'error'],
    ['a malformed answer', async () => ({ ok: 1 }) as unknown as AuthResult, 'error'],
    ['no answer', async () => undefined as unknown as AuthResult, 'error'],
  ])('keeps balances hidden in the Android app on %s', async (_n, answer, reason) => {
    expect(await verifyDeviceOwner(env({ native: true, phone: auth(answer) }))).toEqual({ ok: false, reason });
  });

  it('reveals in a desktop browser without a check, the brief default', async () => {
    expect(await verifyDeviceOwner(env({}))).toEqual({ ok: true });
  });

  it('refuses in a phone browser with no platform authenticator', async () => {
    expect(await verifyDeviceOwner(env({ touch: true, browser: auth(async () => ({ ok: true }), { available: false, reason: 'UNSUPPORTED' }) }))).toEqual({ ok: false, reason: 'no-check' });
  });

  it('refuses in a phone browser when the availability check throws', async () => {
    const throwing: AppLockAuthenticator = { ...never, isAvailable: async () => Promise.reject(new Error('x')) };
    expect(await verifyDeviceOwner(env({ touch: true, browser: throwing }))).toEqual({ ok: false, reason: 'error' });
  });
});
