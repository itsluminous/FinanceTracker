/**
 * Inside the Android app, a full load of any path but / shows the home page (Capacitor serves the
 * root index.html for every path without a dot). These tests pin the helper and make sure no other
 * code does a full load of its own.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ native: false }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => state.native } }));

import { reloadPage, replaceWithFullLoad } from '@/lib/native/full-load';

function fakeLocation() {
  return { replace: vi.fn(), reload: vi.fn() } as unknown as Location & {
    replace: ReturnType<typeof vi.fn>;
    reload: ReturnType<typeof vi.fn>;
  };
}

beforeEach(() => {
  state.native = false;
});

describe('full page loads', () => {
  it('load the asked path on the website', () => {
    const loc = fakeLocation();
    replaceWithFullLoad('/auth/login', loc);
    reloadPage(loc);
    expect(loc.replace).toHaveBeenCalledWith('/auth/login');
    expect(loc.reload).toHaveBeenCalledTimes(1);
  });

  it('go to / inside the app, so the page tree matches the address', () => {
    state.native = true;
    const loc = fakeLocation();
    replaceWithFullLoad('/auth/login', loc);
    reloadPage(loc);
    expect(loc.replace.mock.calls).toEqual([['/'], ['/']]);
    expect(loc.reload).not.toHaveBeenCalled();
  });
});

describe('no other full page load', () => {
  const ROOT = path.resolve(__dirname, '..');
  const ALLOWED = new Set(['lib/native/full-load.ts']);
  const walk = (dir: string): string[] =>
    readdirSync(path.join(ROOT, dir)).flatMap((name) => {
      const rel = path.join(dir, name);
      if (rel.startsWith(path.join('lib', 'dev-preview'))) return [];
      return statSync(path.join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
    });

  it('uses the helper everywhere', () => {
    const offenders = ['app', 'components', 'hooks', 'lib']
      .flatMap(walk)
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('.dev.') && !ALLOWED.has(f))
      .filter((f) => /location\s*\.\s*(replace|reload|assign)\s*\(|location\.href\s*=[^=]/.test(readFileSync(path.join(ROOT, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
