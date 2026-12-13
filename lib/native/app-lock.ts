/**
 * The app lock's native side on Android (android/.../applock/AppLockPlugin.java). The page owns the
 * lock state; this module only asks the phone. Every answer fails closed: anything other than a
 * plugin result of exactly { ok: true } means "still locked".
 *
 * Off Android (the website, desktop, tests) nothing is called: isAvailable says NOT_NATIVE and
 * authenticate refuses.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export type AppLockFailure = 'CANCELLED' | 'LOCKOUT' | 'NO_SCREEN_LOCK' | 'BAD_ARGUMENT' | 'NOT_NATIVE' | 'ERROR';
export type AppLockUnavailable = 'NO_SCREEN_LOCK' | 'UNSUPPORTED' | 'NOT_NATIVE';

export type AppLockAvailability = { available: true } | { available: false; reason: AppLockUnavailable };
export type AppLockResult = { ok: true } | { ok: false; code: AppLockFailure };

interface AppLockPlugin {
  isAvailable(): Promise<{ available?: unknown; reason?: unknown }>;
  authenticate(options: { title: string; subtitle?: string }): Promise<{ ok?: unknown }>;
  setSecureWindow(options: { enabled: boolean }): Promise<void>;
}

const AppLock = registerPlugin<AppLockPlugin>('AppLock');

const FAILURES: readonly AppLockFailure[] = ['CANCELLED', 'LOCKOUT', 'NO_SCREEN_LOCK', 'BAD_ARGUMENT'];
const UNAVAILABLE: readonly AppLockUnavailable[] = ['NO_SCREEN_LOCK', 'UNSUPPORTED'];

/** True only inside the Android app, where the AppLock plugin exists. */
export function hasNativeAppLock(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/** Whether the phone has a screen lock the prompt can use. An error counts as UNSUPPORTED. */
export async function nativeAppLockAvailability(): Promise<AppLockAvailability> {
  if (!hasNativeAppLock()) return { available: false, reason: 'NOT_NATIVE' };
  try {
    const r = await AppLock.isAvailable();
    if (r?.available === true) return { available: true };
    const reason = UNAVAILABLE.find((code) => code === r?.reason);
    return { available: false, reason: reason ?? 'UNSUPPORTED' };
  } catch {
    return { available: false, reason: 'UNSUPPORTED' };
  }
}

/**
 * Shows the phone's fingerprint, face or screen lock prompt. Resolves { ok: true } only when the
 * plugin resolved with ok === true (onAuthenticationSucceeded). A rejection carries one of the
 * plugin's fixed codes, and any other answer is ERROR.
 */
export async function authenticateWithPhone(title: string, subtitle?: string): Promise<AppLockResult> {
  if (!hasNativeAppLock()) return { ok: false, code: 'NOT_NATIVE' };
  if (typeof title !== 'string' || title.trim() === '') return { ok: false, code: 'BAD_ARGUMENT' };
  try {
    const r = await AppLock.authenticate(subtitle ? { title, subtitle } : { title });
    return r?.ok === true ? { ok: true } : { ok: false, code: 'ERROR' };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { ok: false, code: FAILURES.find((c) => c === code) ?? 'ERROR' };
  }
}

/**
 * Turns FLAG_SECURE on or off now and stores it for the next launch, so recent apps show a blank
 * preview and screenshots are blocked while the lock is on. True when the phone confirmed it.
 * Off Android there is nothing to set, so it is false.
 */
export async function setSecureWindow(enabled: boolean): Promise<boolean> {
  if (!hasNativeAppLock()) return false;
  try {
    await AppLock.setSecureWindow({ enabled: enabled === true });
    return true;
  } catch {
    return false;
  }
}
