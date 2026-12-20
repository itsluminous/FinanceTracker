/**
 * Static checks on the data migration that starts saved HDFC and PNB logins at filling (no
 * Postgres server runs here, so the SQL is read as text). Whether it runs on a real database is
 * not covered here: it has not been run against any database.
 */
import { markdownProse, readRepoFile, statementsOf, withoutStrings } from './sql-test-helpers';

const MIGRATION = 'supabase/migrations/20261224000000_logins_fill_by_default.sql';
const VERIFY = 'supabase/verify_20261224_logins_fill_by_default.sql';
const ROLLBACK = 'supabase/ROLLBACK_20261224_logins_fill_by_default.md';

describe('logins fill by default: migration', () => {
  const stmts = statementsOf(MIGRATION);
  const sql = stmts.join(';\n');
  const code = withoutStrings(sql);

  it('runs in one transaction', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[stmts.length - 1]).toBe('commit');
  });

  it('changes only login_mode, from user_types to autofill, on HDFC and PNB logins listed first', () => {
    expect(sql).toContain("where l.provider in('hdfc','pnb') and l.login_mode = 'user_types'");
    expect(sql).toContain("set login_mode = 'autofill'");
    expect(code).not.toMatch(/login_mode_cap|login_cap_/);
    expect(code).not.toMatch(/alter table public\.provider_logins|drop |delete from/);
  });

  it('stops on a second run, and keeps its list away from the app', () => {
    expect(sql).toContain("if to_regclass('public.migration_20261224_login_mode_before') is not null then");
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('revoke all on public.migration_20261224_login_mode_before from public,anon,authenticated');
  });
});

describe('logins fill by default: verify and rollback', () => {
  it('the verify script holds only queries and writes nothing', () => {
    const stmts = statementsOf(VERIFY);
    expect(stmts.length).toBeGreaterThan(0);
    for (const s of stmts) expect(s).toMatch(/^(with|select) /);
    expect(withoutStrings(stmts.join(';\n'))).not.toMatch(/\b(insert|update|delete|merge|truncate|drop|create|alter|grant|revoke|lock|do|begin|commit|set)\b/);
  });

  it('the rollback runs by hand, reads plainly, and puts back only logins still at autofill', () => {
    const md = readRepoFile(ROLLBACK);
    expect(md).toContain('No tool runs it as a migration.');
    expect(markdownProse(md)).not.toMatch(/[\u2013\u2014;]|--/);
    expect(md).toContain("where b.login_id = l.id and l.login_mode = 'autofill';");
  });
});
