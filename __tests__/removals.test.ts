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

/** Tests and their fakes live beside the code (lib/x/__tests__, lib/x/testing) and are never built into the app. */
const isTestCode = (file: string) => /(^|\/)(__tests__|testing)\//.test(file);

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
    for (const { file, text } of sourceFiles) {
      for (const match of text.matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
        // The leak test's switch to its naive serializer, read in that test only.
        if (match[1] === 'LEAK_SERIALIZER' && file === 'lib/diagnostics/__tests__/leak.test.ts') continue;
        envNames.add(match[1]);
      }
    }
    for (const name of envNames) {
      expect(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NODE_ENV', 'PF_DEV_PREVIEW']).toContain(name);
    }
  });

  it('reaches a local capture folder from tests only', () => {
    // lib/refresh/testing/local-capture.ts reads a *_CAPTURE_DIR variable that kupraki sets to his
    // own capture folder, outside git. No app code may import it.
    const users = sourceFiles.filter(({ text }) => /testing\/local-capture['"]/.test(text)).map((f) => f.file);
    for (const f of users) expect(f).toMatch(/(^|\/)__tests__\/[^/]+\.test\.ts$/);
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
    // The refresh saves holdings the same way: no member parameter, the member read from the
    // caller's own membership, and the RPC called once, with that member.
    const refresh = readFileSync(path.join(ROOT, 'lib/db/refresh.ts'), 'utf8');
    expect(refresh).toMatch(/export async function saveMyHoldings\(db: Db, userId: string, w: HoldingsWrite\)/);
    expect(refresh).toMatch(/const own = await ownMemberId\(db, userId\);\s*if \(own === null \|\| own !== w\.loginMemberId\) throw new NotOwnMemberError\(\);/);
    expect(refresh.match(/rpc\('save_holding_values'/g)).toHaveLength(1);
    expect(refresh).toMatch(/p_member: own,/);
    expect(refresh).not.toMatch(/p_member: w\./);
    // Typed accounts save the same way: the member from the caller's own membership row, the RPC
    // in one private helper, and that helper handed only that member.
    const typed = readFileSync(path.join(ROOT, 'lib/db/typed-accounts.ts'), 'utf8');
    expect(typed.match(/rpc\('save_holding_values'/g)).toHaveLength(1);
    expect(typed).toMatch(/async function saveValues\(db: Db, memberId: string,/);
    expect(typed).not.toMatch(/export\s+async\s+function\s+saveValues/);
    expect(typed).toMatch(/p_member: memberId,/);
    expect(typed).toMatch(/const member = await myMemberId\(db, userId\);/);
    // Adding an account, saving typed values and the US stocks rate update.
    expect(typed.match(/saveValues\(db, (memberId|member\.value),/g)).toHaveLength(3);
    for (const { file, text } of sourceFiles) {
      if (['lib/db/values.ts', 'lib/db/refresh.ts', 'lib/db/typed-accounts.ts', 'lib/database.types.ts', 'lib/categories.ts'].includes(file) || file.startsWith('lib/dev-preview/') || isTestCode(file)) continue;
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
    // sessionStorage. The refresh keeps its per-login policy and attempt ledger (login ids, modes,
    // codes and times) and the allowlisted refresh logs in localStorage, and, for a capped login
    // deleted in its cool-off, the provider id and the cool-off's end. A shared day link opened
    // while signed out keeps its checked date in sessionStorage until sign-in. None of them holds an
    // amount or a secret.
    const setters = sourceFiles
      .filter(({ file }) => !file.startsWith('lib/dev-preview/') && !isTestCode(file))
      .filter(({ text }) => /\.setItem\(/.test(text))
      .map((f) => f.file)
      .sort();
    expect(setters).toEqual([
      'components/balance-visibility.tsx',
      'lib/app-links/link-target.ts',
      'lib/app-lock/settings.ts',
      'lib/diagnostics/store.ts',
      'lib/member-ticks.ts',
      'lib/native/full-load.ts',
      'lib/refresh-ui/deleted-cap-hold.ts',
      'lib/refresh-ui/local-policy-store.ts',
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
      // Tests beside the code use the fake too; they are never built into the app.
      .filter((file) => !file.startsWith('lib/dev-preview/') && !isTestCode(file));
    expect(importers.sort()).toEqual([
      'app/dev/preview/page.dev.tsx',
      'app/dev/refresh-preview/refresh-preview.dev.tsx',
      'lib/db/browser-client.ts',
      'lib/fx/rate-source.ts',
      'next.config.ts',
    ]);
    // An app file that imports the fake is a dev-only file (.dev.tsx), which a build never compiles.
    for (const file of importers.filter((f) => f.startsWith('app/'))) expect(file).toMatch(/\.dev\.tsx$/);
    // browser-client and the rate source only name their fakes in a comment.
    for (const file of ['lib/db/browser-client.ts', 'lib/fx/rate-source.ts']) {
      expect(readFileSync(path.join(ROOT, file), 'utf8')).not.toMatch(/^import .*dev-preview/m);
    }
  });
});
