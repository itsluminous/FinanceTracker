/**
 * Full page loads that work both on the website and inside the Android app.
 *
 * Inside the app, Capacitor answers every path without a dot (/auth/login, /invitations) with the
 * root index.html, which is the home page. A full load of /auth/login would show the home page
 * under the sign-in address and never reach sign in. So inside the app every full load goes to /.
 * The asked path is kept for that one load (takeFullLoadTarget), and AuthHandler goes there with
 * client navigation, which works, before it checks the session. On the website the path loads as
 * asked.
 *
 * Every full load in the app goes through here. __tests__/full-load.test.ts fails on the usual
 * other forms (location.replace, reload, assign, location or location.href assignment). It reads
 * the source, so it cannot catch every way to load a page.
 */
import { Capacitor } from '@capacitor/core';
import { ROUTES } from '@/lib/landing';

const TARGET_KEY = 'pf-full-load-target';
const TARGETS: readonly string[] = Object.values(ROUTES);

function inNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** A full load of `path`, replacing the current history entry. */
export function replaceWithFullLoad(path: string, target: Location = window.location, storage?: Storage): void {
  if (!inNativeApp()) {
    target.replace(path);
    return;
  }
  try {
    const s = storage ?? window.sessionStorage;
    if (TARGETS.includes(path) && path !== '/') s.setItem(TARGET_KEY, path);
  } catch {
    // No storage: the load to / still happens and AuthHandler routes as usual.
  }
  target.replace('/');
}

/**
 * The page a full load inside the app asked for, read once and removed. Only one of the app's own
 * routes is ever returned, so a stored value cannot send the person anywhere else.
 */
export function takeFullLoadTarget(storage?: Storage): string | null {
  if (!inNativeApp()) return null;
  try {
    const s = storage ?? window.sessionStorage;
    const value = s.getItem(TARGET_KEY);
    s.removeItem(TARGET_KEY);
    return value !== null && TARGETS.includes(value) && value !== '/' ? value : null;
  } catch {
    return null;
  }
}

/** Reloads the current page. Inside the app it loads / instead, for the reason above. */
export function reloadPage(target: Location = window.location): void {
  if (inNativeApp()) target.replace('/');
  else target.reload();
}
