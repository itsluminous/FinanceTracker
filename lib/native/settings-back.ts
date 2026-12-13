/**
 * The page side of Android's Back on Settings pages (android/.../navigation/BackNavigation.java).
 * The app asks window.__pfSettingsBack() before going back:
 * - "closed": the page closed a dialog, so Back is done
 * - "pass": Back goes to Android (for example while the app lock covers the page)
 * - "back": go to the page before, as the page's back arrow does
 * Settings pages set the hook while they are shown. With no hook, Back goes to the page before.
 */
export const SETTINGS_BACK_HOOK = '__pfSettingsBack';

export type SettingsBackAnswer = 'closed' | 'pass' | 'back';

type HookWindow = Window & { [SETTINGS_BACK_HOOK]?: () => SettingsBackAnswer };

/** Sets the hook. Returns a function that removes it, only if it is still this one. */
export function setSettingsBackHandler(handler: () => SettingsBackAnswer, target: Window = window): () => void {
  const w = target as HookWindow;
  const hook = () => {
    try {
      const answer = handler();
      return answer === 'closed' || answer === 'pass' ? answer : 'back';
    } catch {
      return 'back';
    }
  };
  w[SETTINGS_BACK_HOOK] = hook;
  return () => {
    if (w[SETTINGS_BACK_HOOK] === hook) delete w[SETTINGS_BACK_HOOK];
  };
}
