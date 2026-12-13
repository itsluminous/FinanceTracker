/**
 * Guards for what the rebuild removed. They read the source tree, so a
 * removed piece cannot come back unnoticed.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const SOURCE_DIRS = ['app', 'components', 'hooks', 'lib', 'locales'];
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/;

function walk(dir: string): string[] {
  const full = path.join(ROOT, dir);
  let entries: string[];
  try {
    entries = readdirSync(full);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    const rel = path.join(dir, name);
    return statSync(path.join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
  });
}

const sourceFiles = [...SOURCE_DIRS.flatMap(walk), 'next.config.ts', 'package.json']
  .filter((file) => SOURCE_EXT.test(file))
  .map((file) => ({ file, text: readFileSync(path.join(ROOT, file), 'utf8') }));

describe('no server code', () => {
  it('has no app/api folder', () => {
    expect(walk('app/api')).toEqual([]);
  });

  it('has no route handlers, server actions or middleware anywhere', () => {
    const appFiles = walk('app');
    expect(appFiles.filter((f) => /(^|\/)route\.(ts|tsx|js)$/.test(f))).toEqual([]);
    expect(sourceFiles.filter(({ text }) => /^\s*['"]use server['"]/m.test(text)).map((f) => f.file)).toEqual([]);
    for (const name of ['middleware.ts', 'middleware.js', 'proxy.ts', 'proxy.js']) {
      expect(() => statSync(path.join(ROOT, name))).toThrow();
    }
  });

  it('builds a static export', () => {
    const config = readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8');
    expect(config).toMatch(/output:\s*'export'/);
    expect(config).not.toMatch(/ignoreBuildErrors|ignoreDuringBuilds/);
  });
});

describe('no service-role key', () => {
  it('never names the service role key or role in app code', () => {
    const hits = sourceFiles.filter(({ text }) => /SERVICE_ROLE|service_role|serviceRole/i.test(text)).map((f) => f.file);
    expect(hits).toEqual([]);
  });

  it('reads only public Supabase settings from the environment', () => {
    const envNames = new Set<string>();
    for (const { text } of sourceFiles) {
      for (const match of text.matchAll(/process\.env\.([A-Z0-9_]+)/g)) envNames.add(match[1]);
    }
    for (const name of envNames) {
      expect(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NODE_ENV', 'PF_DEV_PREVIEW']).toContain(name);
    }
  });
});

describe('no person picker', () => {
  it('has no profile selector, admin approval panel or guided chat', () => {
    const banned = /ProfileSelector|profile-selector|select-profile|selectedProfile|AdminPanel|admin-panel|FinanceAssistantChat|finance-assistant-chat|user_profile_links|user_profiles|financial_entries/;
    const hits = sourceFiles.filter(({ text }) => banned.test(text)).map((f) => f.file);
    expect(hits).toEqual([]);
  });

  it('has no admin, profiles or analytics pages', () => {
    for (const dir of ['app/admin', 'app/profiles', 'app/analytics']) expect(walk(dir)).toEqual([]);
  });

  it('saves values without a member parameter', () => {
    const values = readFileSync(path.join(ROOT, 'lib/db/values.ts'), 'utf8');
    expect(values).toMatch(/export async function saveMyCategoryValues\(\s*db: Db,\s*userId: string,\s*date: string,\s*values: DayValues,?\s*\)/);
    // The only call of the save RPC passes the member from the caller's own membership.
    expect(values.match(/rpc\('save_category_values'/g)).toHaveLength(1);
    // The RPC sits in one private helper. Both save functions hand it the
    // member read from the caller's own membership, never an argument.
    expect(values).not.toMatch(/export\s+async\s+function\s+saveForOwnMember/);
    expect(values).toMatch(/p_member: memberId/);
    expect(values.match(/saveForOwnMember\(db, memberId,/g)).toHaveLength(2);
    expect(values).toMatch(/export async function saveMyDayValues\(\s*db: Db,\s*userId: string,\s*date: string,\s*values: DayValues,\s*today: string = localToday\(\),?\s*\)/);
    for (const { file, text } of sourceFiles) {
      if (['lib/db/values.ts', 'lib/database.types.ts', 'lib/categories.ts'].includes(file) || file.startsWith('lib/dev-preview/')) continue;
      expect(text, file).not.toMatch(/save_category_values|save_holding_values/);
    }
  });
});

describe('no amounts kept in localStorage', () => {
  it('writes to storage only in the stores that hold no amount', () => {
    // Every setItem in app code. The ticks store writes member ids to
    // localStorage, the balance timer writes an expiry to sessionStorage, the
    // app lock writes its on, off and timeout setting to localStorage, and a
    // full load in the Android app writes one of the app's routes to
    // sessionStorage. None of them holds an amount or a secret.
    const setters = sourceFiles
      .filter(({ file }) => !file.startsWith('lib/dev-preview/'))
      .filter(({ text }) => /\.setItem\(/.test(text))
      .map((f) => f.file)
      .sort();
    expect(setters).toEqual([
      'components/balance-visibility.tsx',
      'lib/app-lock/settings.ts',
      'lib/member-ticks.ts',
      'lib/native/full-load.ts',
    ]);
    const timer = readFileSync(path.join(ROOT, 'components/balance-visibility.tsx'), 'utf8');
    expect(timer).not.toMatch(/localStorage\.setItem/);
  });
});

describe('dev preview stays out of builds', () => {
  it('routes preview pages only under next dev', async () => {
    const { pageExtensionsFor, previewEnabled } = await import('@/lib/dev-preview/page-extensions');
    expect(pageExtensionsFor('phase-production-build')).not.toContain('dev.tsx');
    expect(pageExtensionsFor('phase-development-server')[0]).toBe('dev.tsx');
    expect(previewEnabled('phase-production-build', { PF_DEV_PREVIEW: '1' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(previewEnabled('phase-development-server', { PF_DEV_PREVIEW: '1' } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(previewEnabled('phase-development-server', {} as unknown as NodeJS.ProcessEnv)).toBe(false);
  });

  it('imports the fake client only from dev-only files', () => {
    const importers = sourceFiles
      .filter(({ text }) => /dev-preview\/(fake-|preview-data)/.test(text))
      .map((f) => f.file)
      .filter((file) => !file.startsWith('lib/dev-preview/'));
    expect(importers.sort()).toEqual(['app/dev/preview/page.dev.tsx', 'lib/db/browser-client.ts', 'next.config.ts']);
    // browser-client only names the fake in a comment.
    const real = readFileSync(path.join(ROOT, 'lib/db/browser-client.ts'), 'utf8');
    expect(real).not.toMatch(/^import .*dev-preview/m);
  });
});
