/**
 * Static checks on the data migration that starts saved HDFC and PNB logins at filling (no
 * Postgres server runs here, so the SQL is read as text). Whether it runs on a real database is
 * not covered here: it has not been run against any database.
 */
import { offeredLoginModes, providerById } from '@/lib/providers/registry';
import { markdownProse, readRepoFile, statementsOf, withoutStrings } from './sql-test-helpers';

const MIGRATION = 'supabase/migrations/20261224000000_logins_fill_by_default.sql';
const VERIFY = 'supabase/verify_20261224_logins_fill_by_default.sql';
const ROLLBACK = 'supabase/ROLLBACK_20261224_logins_fill_by_default.md';
/**
 * The providers this migration moves, frozen as shipped in v0.0.2: the two whose readers could
 * fill then. A provider that gains filling later is not added here, because a migration that has
 * shipped is never edited. Its saved logins stay at typing unless a new migration moves them.
 */
const MIGRATED = ['hdfc', 'pnb'];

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
    // One update, of one column, after the list is filled.
    expect(code.match(/update public\.provider_logins/g)).toHaveLength(1);
    expect(sql).toMatch(/update public\.provider_logins l\s+set login_mode = 'autofill'\s+from /);
    expect(sql.indexOf('insert into public.migration_20261224_login_mode_before')).toBeLessThan(sql.indexOf('update public.provider_logins'));
  });

  it('touches exactly the providers it shipped for, each of which can fill', () => {
    for (const id of MIGRATED) expect(offeredLoginModes(providerById(id)!)).toContain('autofill');
    const fillers = MIGRATED.map((id) => `'${id}'`);
    expect(sql).toContain(`where l.provider in(${fillers.join(',')})`);
  });

  it('stops with an error, before it makes or changes anything, when the app is already in use (D2-S1, D3-C1)', () => {
    const fillers = MIGRATED.map((id) => `'${id}'`).join(',');
    const guard = `if exists(select 1 from public.provider_logins where provider in(${fillers}) and login_mode <> 'user_types') then`;
    expect(sql).toContain(guard);
    expect(sql.slice(sql.indexOf(guard))).toMatch(/^[^;]*then\s+raise exception '[^']*'/);
    expect(sql.indexOf(guard)).toBeLessThan(sql.indexOf('create table public.migration_20261224_login_mode_before'));
    expect(sql.indexOf("if to_regclass('public.migration_20261224_login_mode_before')")).toBeLessThan(sql.indexOf('create table public.migration_20261224_login_mode_before'));
  });

  it('stops on a second run, and keeps its list away from the app', () => {
    expect(sql).toMatch(/if to_regclass\('public\.migration_20261224_login_mode_before'\) is not null then\s+raise notice '[^']*';\s+return;/);
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('revoke all on public.migration_20261224_login_mode_before from public,anon,authenticated,service_role');
  });
});

describe('logins fill by default: verify and rollback', () => {
  it('the verify script checks the moved logins and every right on the list table (D1-C5, D1-S5)', () => {
    const v = readRepoFile(VERIFY);
    expect(v).toContain("'every listed login is now at autofill'");
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect(v).toContain(`has_table_privilege('${role}', 'public.migration_20261224_login_mode_before', 'select,insert,update,delete,truncate,references,trigger')`);
    }
  });

  it('the families rollback drops the list table before provider_logins (D2-S4)', () => {
    const md = readRepoFile('supabase/ROLLBACK_20261213_families_schema.md');
    expect(md).toMatch(/drop table if exists\s+public\.migration_20261224_login_mode_before,[\s\S]*public\.provider_logins/);
  });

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

  it('never tells the owner to drop the list table that guards a second run (D1-S1)', () => {
    const blocks = [...readRepoFile(ROLLBACK).matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) expect(b).not.toMatch(/drop table/i);
    expect(readRepoFile(MIGRATION)).not.toMatch(/Drop it once/);
  });
});
