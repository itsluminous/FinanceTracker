// @vitest-environment node
/**
 * The Android launcher icon is the website's icon. scripts/make-android-icons.mjs renders it from
 * lib/app-icon.ts and records what it wrote in scripts/android-icons.stamp.json. Rendering needs
 * the network (Twemoji), so this test checks the committed files instead: they are the ones the
 * script wrote for the current website icon, at the right sizes, with the emoji inside the
 * adaptive icon's safe zone, and the manifest uses them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_ICON_BACKGROUND,
  APP_ICON_GLYPH,
  APP_ICON_TILE_GLYPH_SIZE,
  APP_ICON_TILE_SIZE,
} from '../lib/app-icon';
import {
  MIN_INK_SHARE,
  iconInputsHash,
  inkPixels,
  maxInkRadius,
  readPng,
  readPngSize,
} from '../scripts/icon-check.mjs';

const ROOT = path.resolve(__dirname, '..');
const RES = path.join(ROOT, 'android/app/src/main/res');
const DENSITIES: Record<string, number> = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const REGENERATE = 'run node scripts/make-android-icons.mjs (docs/android-release.md)';

const stamp = JSON.parse(readFileSync(path.join(ROOT, 'scripts/android-icons.stamp.json'), 'utf8')) as {
  glyph: string;
  background: string;
  inputs: string;
  files: Record<string, string>;
};
const read = (rel: string) => readFileSync(path.join(RES, rel));

describe('Android launcher icon', () => {
  it('was generated from the current website icon', () => {
    expect(stamp.glyph, REGENERATE).toBe(APP_ICON_GLYPH);
    expect(stamp.background, REGENERATE).toBe(APP_ICON_BACKGROUND);
    // The generator, its helpers, lib/app-icon.ts (emoji size included) and next/og's version.
    expect(stamp.inputs, REGENERATE).toBe(iconInputsHash(ROOT));
    // app/icon.svg is static, so it cannot import lib/app-icon.ts; it must show the same emoji.
    expect(readFileSync(path.join(ROOT, 'app/icon.svg'), 'utf8')).toContain(`>${APP_ICON_GLYPH}<`);
  });

  it('holds exactly the files the script wrote', () => {
    const expected = Object.keys(DENSITIES).flatMap((d) =>
      ['ic_launcher', 'ic_launcher_round', 'ic_launcher_foreground'].map((n) => `mipmap-${d}/${n}.png`),
    );
    expect(Object.keys(stamp.files).sort()).toEqual([...expected, 'values/ic_launcher_background.xml'].sort());
    for (const [rel, sha] of Object.entries(stamp.files)) {
      expect(createHash('sha256').update(read(rel)).digest('hex'), `${rel}: ${REGENERATE}`).toBe(sha);
    }
  });

  it.each(Object.entries(DENSITIES))('has the right sizes at %s', (density, scale) => {
    const size = (name: string) => readPngSize(read(`mipmap-${density}/${name}.png`));
    expect(size('ic_launcher')).toEqual({ width: 48 * scale, height: 48 * scale });
    expect(size('ic_launcher_round')).toEqual({ width: 48 * scale, height: 48 * scale });
    expect(size('ic_launcher_foreground')).toEqual({ width: 108 * scale, height: 108 * scale });
  });

  it.each(Object.entries(DENSITIES))('keeps the %s foreground inside the 66 dp safe zone', (density, scale) => {
    const png = readPng(read(`mipmap-${density}/ic_launcher_foreground.png`));
    expect(maxInkRadius(png)).toBeGreaterThan(20 * scale); // the emoji is there
    expect(maxInkRadius(png)).toBeLessThanOrEqual(33 * scale);
  });

  // The script refuses to write icons without the emoji (next/og draws nothing when the Twemoji fetch
  // fails). The same measure on the committed files, and on blank images.
  it.each(Object.entries(DENSITIES))('shows the emoji in every %s icon', (density, scale) => {
    const tileRgb = [1, 3, 5].map((i) => parseInt(APP_ICON_BACKGROUND.slice(i, i + 2), 16));
    const share = APP_ICON_TILE_GLYPH_SIZE / APP_ICON_TILE_SIZE;
    const glyph = 44 * scale * share; // the 44 dp legacy tile
    for (const name of ['ic_launcher', 'ic_launcher_round']) {
      const png = readPng(read(`mipmap-${density}/${name}.png`));
      expect(inkPixels(png, tileRgb), name).toBeGreaterThan(MIN_INK_SHARE * glyph * glyph);
    }
    const fg = readPng(read(`mipmap-${density}/ic_launcher_foreground.png`));
    expect(inkPixels(fg)).toBeGreaterThan(MIN_INK_SHARE * (72 * scale * share) ** 2); // the 72 dp visible tile
  });

  it('counts no ink in a blank tile or a transparent image', () => {
    const size = 48;
    const white = { width: size, height: size, rgba: Buffer.alloc(size * size * 4, 255) };
    const clear = { width: size, height: size, rgba: Buffer.alloc(size * size * 4, 0) };
    expect(inkPixels(white, [255, 255, 255])).toBe(0);
    expect(inkPixels(clear)).toBe(0);
    expect(maxInkRadius(clear)).toBe(0);
  });

  it('uses the website tile colour as the adaptive background', () => {
    // Android colour resources read #RRGGBBAA as #AARRGGBB and take no CSS colour names.
    expect(APP_ICON_BACKGROUND).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(read('values/ic_launcher_background.xml').toString()).toContain(
      `<color name="ic_launcher_background">${APP_ICON_BACKGROUND}</color>`,
    );
    for (const name of ['ic_launcher', 'ic_launcher_round']) {
      const xml = read(`mipmap-anydpi-v26/${name}.xml`).toString();
      expect(xml).toContain('<background android:drawable="@color/ic_launcher_background"/>');
      expect(xml).toContain('<foreground android:drawable="@mipmap/ic_launcher_foreground"/>');
    }
  });

  it('is the icon the manifest names, with no leftover template drawables', () => {
    const manifest = readFileSync(path.join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"');
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"');
    expect(existsSync(path.join(RES, 'drawable/ic_launcher_background.xml'))).toBe(false);
    expect(existsSync(path.join(RES, 'drawable-v24/ic_launcher_foreground.xml'))).toBe(false);
  });
});
