#!/usr/bin/env node
// Renders the Android launcher icons from the website's icon (lib/app-icon.ts), with the same
// renderer the website build uses for app/apple-icon.tsx (next/og, which draws the emoji as Twemoji).
//
//   node scripts/make-android-icons.mjs           write the icons, the colour and the stamp
//   node scripts/make-android-icons.mjs --check   render in memory and fail if a committed file differs
//
// Needs Node 22.18 or newer (it imports a .ts file; Node may warn MODULE_TYPELESS_PACKAGE_JSON,
// which is harmless) and network access: next/og fetches the Twemoji image for the emoji, as the
// website build does. It renders everything and checks that the emoji is there before it writes.
// Writes, under android/app/src/main/res:
//   mipmap-<density>/ic_launcher.png             48 dp, for Android 7: the website's home screen icon
//                                                as a 44 dp rounded square
//   mipmap-<density>/ic_launcher_round.png       48 dp, the same as a 44 dp circle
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
import {
  APP_ICON_BACKGROUND,
  APP_ICON_GLYPH,
  APP_ICON_TILE_GLYPH_SIZE,
  APP_ICON_TILE_SIZE,
} from '../lib/app-icon.ts';
import { MIN_INK_SHARE, iconInputsHash, inkPixels, maxInkRadius, readPng } from './icon-check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RES = join(ROOT, 'android/app/src/main/res');
const STAMP = join(ROOT, 'scripts/android-icons.stamp.json');

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const TILE_GLYPH = APP_ICON_TILE_GLYPH_SIZE / APP_ICON_TILE_SIZE;
// Android 7 shows the 48 dp legacy icons as drawn. Material keeps them 2 dp in from the edge
// (lint IconLauncherShape: they must not fill the square), so the tile is 44 dp: a rounded square,
// as a phone shows the website's home screen icon, and a circle for ic_launcher_round.
const LEGACY_INSET_DP = 2;
const LEGACY_CORNER = 0.2;
// The adaptive foreground is 108 dp. Launchers show at most the middle 72 dp and keep the middle
// 66 dp circle under every mask. A 56 dp emoji is the website's proportion of the 72 dp tile and
// reaches 31.5 to 32.5 dp from the centre (by density), inside the 33 dp safe-zone radius.
const FOREGROUND_DP = 108;
const FOREGROUND_GLYPH_DP = (72 * APP_ICON_TILE_GLYPH_SIZE) / APP_ICON_TILE_SIZE;
const SAFE_RADIUS_DP = 33;

if (!/^#[0-9A-Fa-f]{6}$/.test(APP_ICON_BACKGROUND)) {
  throw new Error(`lib/app-icon.ts: APP_ICON_BACKGROUND must be #RRGGBB, not ${APP_ICON_BACKGROUND}`);
}
const BACKGROUND_RGB = [1, 3, 5].map((i) => parseInt(APP_ICON_BACKGROUND.slice(i, i + 2), 16));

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

class RenderError extends Error {}

// The emoji must be drawn (ink, a share of the glyph's square: opaque pixels, and on a tile only
// those away from the tile colour) and stay within `radius` of the centre. threshold: alpha at or
// below it does not count for the reach (a circle's anti-aliased rim).
function checkIcon(name, data, { glyph, radius, tile, threshold = 0 }) {
  const png = readPng(data);
  const ink = inkPixels(png, tile ? BACKGROUND_RGB : null);
  if (ink < MIN_INK_SHARE * glyph * glyph) {
    throw new RenderError(
      tile
        ? `${name}: the emoji did not render (${ink} ink pixels): the Twemoji fetch failed, or the emoji is too close to the tile colour ${APP_ICON_BACKGROUND}`
        : `${name}: the emoji did not render (${ink} ink pixels): the Twemoji fetch failed`,
    );
  }
  const reach = maxInkRadius(png, threshold);
  if (reach > radius) {
    throw new RenderError(`${name}: the icon reaches ${reach.toFixed(1)} px from the centre, past ${radius} px`);
  }
}

async function renderAll() {
  const files = new Map();
  for (const [density, scale] of Object.entries(DENSITIES)) {
    const dir = `mipmap-${density}`;
    const legacy = 48 * scale;
    const inset = LEGACY_INSET_DP * scale;
    const tile = legacy - 2 * inset;
    const glyph = TILE_GLYPH * tile;
    const square = await render(
      insetTile(
        inset,
        glyphBox({ fontSize: glyph, background: APP_ICON_BACKGROUND, borderRadius: LEGACY_CORNER * tile }),
      ),
      legacy,
    );
    checkIcon(`${dir}/ic_launcher.png`, square, { glyph, tile: true, radius: (tile / 2) * Math.SQRT2 + 1 });
    files.set(`${dir}/ic_launcher.png`, square);
    const round = await render(
      insetTile(inset, glyphBox({ fontSize: glyph, background: APP_ICON_BACKGROUND, borderRadius: '50%' })),
      legacy,
    );
    checkIcon(`${dir}/ic_launcher_round.png`, round, { glyph, tile: true, radius: tile / 2 + 1.5, threshold: 16 });
    files.set(`${dir}/ic_launcher_round.png`, round);
    const fg = FOREGROUND_GLYPH_DP * scale;
    const foreground = await render(glyphBox({ fontSize: fg }), FOREGROUND_DP * scale);
    checkIcon(`${dir}/ic_launcher_foreground.png`, foreground, { glyph: fg, radius: SAFE_RADIUS_DP * scale });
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
    // The script, lib/app-icon.ts and the next/og version these files came from.
    inputs: iconInputsHash(ROOT),
    files: Object.fromEntries(
      [...files].map(([name, data]) => [name, createHash('sha256').update(data).digest('hex')]),
    ),
  };
  return { files, stamp: Buffer.from(JSON.stringify(stamp, null, 2) + '\n') };
}

const check = process.argv.includes('--check');
let rendered;
try {
  rendered = await renderAll();
} catch (error) {
  // A RenderError is a check above. A failed fetch is next/og unable to load Twemoji (offline, DNS,
  // proxy); say so with its cause. Anything else is a bug or a changed next/og: show the stack.
  let detail;
  if (error instanceof RenderError) detail = error.message;
  else if (error instanceof TypeError && error.message === 'fetch failed') {
    detail = `the Twemoji fetch failed (offline?): ${error.cause?.code ?? error.cause?.message ?? 'no cause given'}`;
  } else detail = error instanceof Error ? error.stack : String(error);
  console.error(`Could not render the icons, so nothing was ${check ? 'compared' : 'written'}:\n  ${detail}`);
  process.exit(2);
}
const all = [...[...rendered.files].map(([name, data]) => [join(RES, name), data]), [STAMP, rendered.stamp]];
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
