'use client';

import { useEffect } from 'react';
import { useTheme } from 'next-themes';
import { setNativeThemeMode } from '@/lib/native/app-theme';

/**
 * Sends the theme the person picked to the Android app, so the status and navigation bars match
 * the page. Renders nothing. On the website it does nothing.
 */
export function NativeThemeSync() {
  const { theme } = useTheme();

  useEffect(() => {
    if (theme === undefined) return;
    void setNativeThemeMode(theme);
  }, [theme]);

  return null;
}
