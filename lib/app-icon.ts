// The app's icon: one emoji, drawn by next/og (Twemoji) on a plain tile. The website renders it in
// app/icon.tsx (favicon) and app/apple-icon.tsx (home screen icon), and
// scripts/make-android-icons.mjs renders the Android launcher icons from the same values.
// Change it here, then run `node scripts/make-android-icons.mjs` (docs/android-release.md).
export const APP_ICON_GLYPH = '💰';

// The home screen icon's tile, and the Android adaptive icon background
// (android/app/src/main/res/values/ic_launcher_background.xml must hold the same colour).
export const APP_ICON_BACKGROUND = '#FFFFFF';
