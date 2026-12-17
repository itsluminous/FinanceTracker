/**
 * Personal data stays out of git (kupraki, 2026-12-17: never commit or push personal information:
 * no real provider pages, even scrubbed, and no names, account numbers, PRAN, PAN, contact details
 * or balances from the family's own data). These run in CI, so a page saved from a provider site
 * cannot come back unnoticed, however it was committed.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
/** What git tracks (a gitignored local capture is not in git, so it does not fail the suite). */
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);

describe('no real provider pages in the repository', () => {
  const fixtures = tracked.filter((f) => f.startsWith('lib/refresh/__fixtures__/'));

  it('has hand-written fixtures to check', () => {
    expect(fixtures.filter((f) => f.endsWith('.html')).length).toBeGreaterThan(100);
  });

  it('tracks no real/ folder or real.json at any depth of the fixtures', () => {
    expect(fixtures.filter((f) => /(^|\/)real(\/|\.json$)/.test(f))).toEqual([]);
  });

  it('tracks no capture folder or saved browser page', () => {
    expect(tracked.filter((f) => /-capture\/|\.(har|mhtml?)$|(^|\/)real\.json$/.test(f))).toEqual([]);
  });

  it('every tracked file passes the personal data check (scripts/staged-check.sh --all)', () => {
    let out = '';
    let code = 0;
    try {
      out = execFileSync('bash', ['scripts/staged-check.sh', '--all'], { cwd: ROOT, encoding: 'utf8' });
    } catch (e) {
      const err = e as { status?: number; stdout?: string };
      code = err.status ?? 1;
      out = err.stdout ?? '';
    }
    // The script prints file and check names only, never the text that matched.
    const lines = out.trim().split('\n').slice(-12);
    // The script counts the files it looked at: every tracked file.
    expect({ code, lines }).toEqual({ code: 0, lines: [`staged-check: 0 hits (${tracked.length} files)`] });
  }, 180_000);
});
