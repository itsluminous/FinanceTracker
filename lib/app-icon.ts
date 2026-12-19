// The app's icon: one emoji, drawn by next/og (Twemoji) on a plain tile. The website renders it in
// app/icon.tsx (favicon) and app/apple-icon.tsx (home screen icon), and
// scripts/make-android-icons.mjs renders the Android launcher icons from the same values.
// Change it here, then run `node scripts/make-android-icons.mjs` (docs/android-release.md).
export const APP_ICON_GLYPH = '💰';

// The home screen icon's tile colour, and the Android adaptive icon background. Six-digit #RRGGBB:
// Android colour resources read eight digits as #AARRGGBB and do not take CSS colour names.
export const APP_ICON_BACKGROUND = '#FFFFFF';

// The home screen icon (app/apple-icon.tsx): a 140 px emoji on a 180 px tile. The Android icons
// keep the same proportion of emoji to tile.
export const APP_ICON_TILE_SIZE = 180;
export const APP_ICON_TILE_GLYPH_SIZE = 140;
