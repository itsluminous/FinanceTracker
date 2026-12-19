// Helpers for scripts/make-android-icons.mjs and __tests__/android-icons.test.ts, with Node built-ins
// only: a reader for the 8-bit RGB or RGBA, non-interlaced PNGs next/og writes, two pixel measures,
// and the hash of what the icons are rendered from.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

// What the Android icons are rendered from: the generator, these helpers, lib/app-icon.ts and the
// installed next (whose next/og draws them). The stamp records it, so the test fails when any of
// them changes and the icons were not regenerated.
export function iconInputsHash(root) {
  const hash = createHash('sha256');
  for (const rel of ['scripts/make-android-icons.mjs', 'scripts/icon-check.mjs', 'lib/app-icon.ts']) {
    hash.update(`${rel}\n`).update(readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n'));
  }
  const next = JSON.parse(readFileSync(join(root, 'node_modules/next/package.json'), 'utf8')).version;
  return hash.update(`next ${next}\n`).digest('hex');
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function readPngSize(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE) || buf.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('not a PNG');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function readPng(buf) {
  const { width, height } = readPngSize(buf);
  const bitDepth = buf[24];
  const colorType = buf[25];
  const interlace = buf[28];
  const channels = { 2: 3, 6: 4 }[colorType];
  if (bitDepth !== 8 || !channels || interlace !== 0) {
    throw new Error(`unsupported PNG: depth ${bitDepth}, colour type ${colorType}, interlace ${interlace}`);
  }
  const idat = [];
  for (let at = 8; at < buf.length; ) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT') idat.push(buf.subarray(at + 8, at + 8 + length));
    if (type === 'IEND') break;
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const prev = Buffer.alloc(stride);
  const line = Buffer.alloc(stride);
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    for (let x = 0; x < stride; x++) {
      const v = raw[start + 1 + x];
      const a = x >= channels ? line[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let p;
      switch (filter) {
        case 0: p = 0; break;
        case 1: p = a; break;
        case 2: p = b; break;
        case 3: p = (a + b) >> 1; break;
        case 4: {
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: throw new Error(`bad PNG filter ${filter}`);
      }
      line[x] = (v + p) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      line.copy(rgba, o, x * channels, x * channels + 3);
      rgba[o + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    line.copy(prev);
  }
  return { width, height, rgba };
}

// The farthest any pixel with alpha above `threshold` sits from the image centre, in pixels.
export function maxInkRadius({ width, height, rgba }, threshold = 0) {
  const cx = width / 2, cy = height / 2;
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > threshold) {
        // the pixel's farthest corner
        const dx = Math.max(Math.abs(x - cx), Math.abs(x + 1 - cx));
        const dy = Math.max(Math.abs(y - cy), Math.abs(y + 1 - cy));
        max = Math.max(max, Math.hypot(dx, dy));
      }
    }
  }
  return max;
}

// The least ink, as a share of the emoji's square, that shows the emoji was drawn. next/og draws
// nothing when the Twemoji fetch fails; the emoji covers about 60% of its square.
export const MIN_INK_SHARE = 0.15;

// How much of the emoji was drawn: opaque pixels, and with a tile colour `rgb` only those clearly
// away from it (null for a transparent image such as the adaptive foreground).
/** @param {{ width: number, height: number, rgba: Uint8Array }} png @param {number[] | null} [rgb] */
export function inkPixels({ width, height, rgba }, rgb = null) {
  let count = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (rgba[i + 3] <= 200) continue;
    if (rgb && Math.max(...rgb.map((v, c) => Math.abs(rgba[i + c] - v))) <= 48) continue;
    count++;
  }
  return count;
}
