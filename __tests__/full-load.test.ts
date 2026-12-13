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

import { reloadPage, replaceWithFullLoad, takeFullLoadTarget } from '@/lib/native/full-load';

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

describe('the asked page survives the load to / inside the app', () => {
  it('is kept for one read, and only for the app\'s own routes', () => {
    state.native = true;
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage;
    const loc = fakeLocation();
    replaceWithFullLoad('/auth/login', loc, storage);
    expect(loc.replace).toHaveBeenCalledWith('/');
    expect(takeFullLoadTarget(storage)).toBe('/auth/login');
    expect(takeFullLoadTarget(storage)).toBeNull();
    replaceWithFullLoad('https://evil.example/', loc, storage);
    expect(takeFullLoadTarget(storage)).toBeNull();
    store.set('pf-full-load-target', '//evil.example');
    expect(takeFullLoadTarget(storage)).toBeNull();
  });

  it('still loads / when storage throws, and keeps nothing for /', () => {
    state.native = true;
    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    } as unknown as Storage;
    const loc = fakeLocation();
    replaceWithFullLoad('/auth/login', loc, broken);
    expect(loc.replace).toHaveBeenCalledWith('/');
    expect(takeFullLoadTarget(broken)).toBeNull();
    const store = new Map<string, string>();
    const storage = { setItem: (k: string, v: string) => void store.set(k, v) } as unknown as Storage;
    replaceWithFullLoad('/', fakeLocation(), storage);
    expect(store.size).toBe(0);
  });

  it('is not kept or read on the website', () => {
    const planted = { getItem: () => '/auth/login', removeItem: () => {} } as unknown as Storage;
    expect(takeFullLoadTarget(planted)).toBeNull();
    const store = new Map<string, string>();
    const storage = { setItem: (k: string, v: string) => void store.set(k, v) } as unknown as Storage;
    replaceWithFullLoad('/auth/login', fakeLocation(), storage);
    expect(store.size).toBe(0);
  });
});

describe('no other full page load', () => {
  const ROOT = path.resolve(__dirname, '..');
  const ALLOWED = new Set([path.join('lib', 'native', 'full-load.ts')]);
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
      .filter((f) =>
        /location\s*\.\s*(replace|reload|assign)\s*\(|location(\.href)?\s*\+?=[^=]|history\.go\(\s*0?\s*\)|['"]_self['"]/.test(
          readFileSync(path.join(ROOT, f), 'utf8'),
        ),
      );
    expect(offenders).toEqual([]);
  });
});
