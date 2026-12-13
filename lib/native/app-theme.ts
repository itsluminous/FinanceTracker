/**
 * Keeps the Android app's window, status bar and navigation bar in the theme the person picked
 * (android/.../apptheme/AppThemePlugin.java). The page's theme comes from next-themes. Off Android
 * nothing is called.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export type NativeThemeMode = 'system' | 'light' | 'dark';

interface AppThemePlugin {
  setMode(options: { mode: NativeThemeMode }): Promise<void>;
}

const AppTheme = registerPlugin<AppThemePlugin>('AppTheme');

/** The next-themes value as a mode the plugin accepts. Anything unknown follows the phone. */
export function toNativeThemeMode(theme: string | undefined | null): NativeThemeMode {
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

function isAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/** Tells the Android app the theme. True when the app took it, false off Android or on an error. */
export async function setNativeThemeMode(theme: string | undefined | null): Promise<boolean> {
  if (!isAndroidApp()) return false;
  try {
    await AppTheme.setMode({ mode: toNativeThemeMode(theme) });
    return true;
  } catch {
    return false;
  }
}
