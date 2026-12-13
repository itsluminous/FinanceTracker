/**
 * Full page loads that work both on the website and inside the Android app.
 *
 * Inside the app, Capacitor answers every path without a dot (/auth/login, /invitations) with the
 * root index.html, which is the home page. A full load of /auth/login would show the home page
 * under the sign-in address and never reach sign in. So inside the app every full load goes to /,
 * and the app's own routing (AuthHandler, the landing rules) takes the person on from there with
 * client navigation, which works. On the website the path loads as asked.
 *
 * Every full load in the app goes through here. __tests__/full-load.test.ts fails on any other
 * window.location.replace, reload or assign.
 */
import { Capacitor } from '@capacitor/core';

function inNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** A full load of `path`, replacing the current history entry. */
export function replaceWithFullLoad(path: string, target: Location = window.location): void {
  target.replace(inNativeApp() ? '/' : path);
}

/** Reloads the current page. Inside the app it loads / instead, for the reason above. */
export function reloadPage(target: Location = window.location): void {
  if (inNativeApp()) target.replace('/');
  else target.reload();
}
