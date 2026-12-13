/**
 * What the app lock asks of the platform: the Android app's AppLock plugin, through the
 * pf-android bridge (lib/native/app-lock.ts), or in a browser a platform authenticator
 * (web-authenticator.ts). Every wrapper fails closed: only a well-formed `{ ok: true }` from the
 * platform counts as unlocked. Anything else, a throw included, is a failure with a reason.
 */
import { authenticateWithPhone, nativeAppLockAvailability, setSecureWindow } from '@/lib/native/app-lock';

export type AuthFailure = 'CANCELLED' | 'LOCKOUT' | 'NO_SCREEN_LOCK' | 'ERROR';
export type AuthResult = { ok: true } | { ok: false; reason: AuthFailure };
export type Availability = { available: true } | { available: false; reason: 'NO_SCREEN_LOCK' | 'UNSUPPORTED' };

export interface PromptText {
  title: string;
  subtitle: string;
}

export interface AppLockAuthenticator {
  isAvailable(): Promise<Availability>;
  authenticate(text: PromptText): Promise<AuthResult>;
  /** Sets FLAG_SECURE on the Android window and stores it for the next launch. True when done. A browser has none: true. */
  setSecureWindow(enabled: boolean): Promise<boolean>;
}

/** The Android app's authenticator. Nothing but the bridge's `{ ok: true }` unlocks. */
export const nativeAuthenticator: AppLockAuthenticator = {
  async isAvailable() {
    try {
      const a = await nativeAppLockAvailability();
      if (a.available === true) return { available: true };
      return { available: false, reason: a.reason === 'NO_SCREEN_LOCK' ? 'NO_SCREEN_LOCK' : 'UNSUPPORTED' };
    } catch {
      return { available: false, reason: 'UNSUPPORTED' };
    }
  },
  async authenticate(text) {
    try {
      const r = await authenticateWithPhone(text.title, text.subtitle);
      if (r && r.ok === true) return { ok: true };
      const code = r && r.ok === false ? r.code : 'ERROR';
      return { ok: false, reason: code === 'CANCELLED' || code === 'LOCKOUT' || code === 'NO_SCREEN_LOCK' ? code : 'ERROR' };
    } catch {
      return { ok: false, reason: 'ERROR' };
    }
  },
  async setSecureWindow(enabled) {
    try {
      return (await setSecureWindow(enabled)) === true;
    } catch {
      return false;
    }
  },
};
