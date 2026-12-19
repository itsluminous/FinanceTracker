#!/usr/bin/env node
// Renders the Android launcher icons from the website's icon (lib/app-icon.ts), with the same
// renderer the website build uses for app/apple-icon.tsx (next/og, which draws the emoji as Twemoji).
//
//   node scripts/make-android-icons.mjs           write the icons, the colour and the stamp
//   node scripts/make-android-icons.mjs --check   render in memory and fail if a committed file differs
//
// Needs Node 22.18 or newer (it imports a .ts file) and network access: next/og fetches the
// Twemoji image for the emoji, as the website build does. Writes, under android/app/src/main/res:
//   mipmap-<density>/ic_launcher.png             48 dp, the website's home screen icon (apple-icon.tsx)
//                                                as a rounded square, for Android 7
//   mipmap-<density>/ic_launcher_round.png       48 dp, the same on a circle
//   mipmap-<density>/ic_launcher_foreground.png  108 dp adaptive foreground, the emoji inside the
//                                                66 dp safe zone so circle and squircle masks keep it whole
//   values/ic_launcher_background.xml            the adaptive background, the website tile colour
// and scripts/android-icons.stamp.json, which __tests__/android-icons.test.ts checks.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImageResponse } from 'next/og.js';
import React from 'react';
import { APP_ICON_BACKGROUND, APP_ICON_GLYPH } from '../lib/app-icon.ts';
import { maxInkRadius, readPng } from './png-read.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RES = join(ROOT, 'android/app/src/main/res');
const STAMP = join(ROOT, 'scripts/android-icons.stamp.json');

export const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
// app/apple-icon.tsx: a 140 px emoji on a 180 px tile.
const TILE_GLYPH = 140 / 180;
// The adaptive foreground is 108 dp. Launchers show at most the middle 72 dp and keep the middle
// 66 dp circle under every mask. A 56 dp emoji is the website's proportion of the 72 dp tile and
// reaches 31.5 dp from the centre, inside the 33 dp safe-zone radius (checked below on every render).
// Android 7 shows the 48 dp legacy icons as drawn. Material keeps them 2 dp in from the edge
// (lint IconLauncherShape: they must not fill the square), so the tile is 44 dp: a rounded square,
// as a phone shows the website's home screen icon, and a circle for ic_launcher_round.
const LEGACY_INSET_DP = 2;
const LEGACY_CORNER = 0.2;
const FOREGROUND_DP = 108;
const FOREGROUND_GLYPH_DP = 56;
const SAFE_RADIUS_DP = 33;

function glyphBox({ fontSize, background, borderRadius }) {
  return React.createElement(
    'div',
    {
      style: {
        fontSize,
        ...(background && { background }),
        ...(borderRadius && { borderRadius }),
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
    },
    APP_ICON_GLYPH,
  );
}

// A tile `inset` px in from each edge of the image, transparent around it.
function insetTile(inset, tile) {
  return React.createElement(
    'div',
    { style: { width: '100%', height: '100%', display: 'flex', padding: inset } },
    tile,
  );
}

async function render(element, size) {
  const response = new ImageResponse(element, { width: size, height: size });
  return Buffer.from(await response.arrayBuffer());
}

// threshold: alpha at or below it does not count (a circle's anti-aliased rim).
function assertInside(name, png, radius, threshold = 0) {
  const reach = maxInkRadius(png, threshold);
  if (reach > radius) {
    throw new Error(`${name}: the icon reaches ${reach.toFixed(1)} px from the centre, past ${radius} px`);
  }
}

export async function renderAll() {
  const files = new Map();
  for (const [density, scale] of Object.entries(DENSITIES)) {
    const dir = `mipmap-${density}`;
    const legacy = 48 * scale;
    const inset = LEGACY_INSET_DP * scale;
    const tile = legacy - 2 * inset;
    const square = await render(
      insetTile(
        inset,
        glyphBox({
          fontSize: TILE_GLYPH * tile,
          background: APP_ICON_BACKGROUND,
          borderRadius: LEGACY_CORNER * tile,
        }),
      ),
      legacy,
    );
    files.set(`${dir}/ic_launcher.png`, square);
    const round = await render(
      insetTile(
        inset,
        glyphBox({ fontSize: TILE_GLYPH * tile, background: APP_ICON_BACKGROUND, borderRadius: '50%' }),
      ),
      legacy,
    );
    assertInside(`${dir}/ic_launcher_round.png`, readPng(round), tile / 2 + 1.5, 16);
    files.set(`${dir}/ic_launcher_round.png`, round);
    const fg = FOREGROUND_DP * scale;
    const foreground = await render(glyphBox({ fontSize: FOREGROUND_GLYPH_DP * scale }), fg);
    assertInside(`${dir}/ic_launcher_foreground.png`, readPng(foreground), SAFE_RADIUS_DP * scale);
    files.set(`${dir}/ic_launcher_foreground.png`, foreground);
  }
  files.set(
    'values/ic_launcher_background.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
        '    <!-- Written by scripts/make-android-icons.mjs from lib/app-icon.ts. Do not edit. -->\n' +
        `    <color name="ic_launcher_background">${APP_ICON_BACKGROUND}</color>\n</resources>\n`,
    ),
  );
  const stamp = {
    note: 'Written by scripts/make-android-icons.mjs. Regenerate with: node scripts/make-android-icons.mjs',
    glyph: APP_ICON_GLYPH,
    background: APP_ICON_BACKGROUND,
    files: Object.fromEntries(
      [...files].map(([name, data]) => [name, createHash('sha256').update(data).digest('hex')]),
    ),
  };
  return { files, stamp: Buffer.from(JSON.stringify(stamp, null, 2) + '\n') };
}

async function main() {
  const check = process.argv.includes('--check');
  const { files, stamp } = await renderAll();
  const all = [...[...files].map(([name, data]) => [join(RES, name), data]), [STAMP, stamp]];
  const stale = [];
  for (const [path, data] of all) {
    if (check) {
      let old = null;
      try {
        old = readFileSync(path);
      } catch {}
      if (!old || !old.equals(data)) stale.push(relative(ROOT, path));
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
      console.log(`wrote ${relative(ROOT, path)}`);
    }
  }
  if (stale.length) {
    console.error(`Out of date, run node scripts/make-android-icons.mjs:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  if (check) console.log('Android icons match lib/app-icon.ts');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
