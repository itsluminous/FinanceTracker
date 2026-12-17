/**
 * Static checks on the drop of the old tables (no Postgres server runs here,
 * so the SQL is read as text). The migration must check, before any drop,
 * that the old tables are unchanged and the new tables hold every old value,
 * then drop each old object by exact name, never with CASCADE, and be safe
 * to run twice. Whether the checks really abort on a real database is not
 * covered here.
 */
import {
  DROP_MIGRATION,
  DROP_ROLLBACK,
  DROP_VERIFY,
  HISTORY_MIGRATION,
  SETUP_FILE,
  bodyOf,
  categoriesFromTypes,
  firstIndex,
  raiseArguments,
  raiseMessages,
  readRepoFile,
  repoFileExists,
  statementsOf,
  withoutStrings,
} from './sql-test-helpers';

const stmts = statementsOf(DROP_MIGRATION);
const code = withoutStrings(stmts.join(';\n'));
const OLD_TABLES = ['financial_entries', 'user_profile_links', 'profiles', 'user_profiles'];
const OLD_FUNCTIONS = [
  'handle_new_user()',
  'set_first_user_as_admin()',
  'delete_own_account()',
  'has_edit_permission(uuid,uuid)',
  'is_admin(uuid)',
  'update_updated_at_column()',
];
const OLD_POLICIES: Record<string, string[]> = {
  financial_entries: ['Users view linked entries', 'Users insert entries', 'Users update entries', 'Users delete entries'],
  user_profile_links: ['Users view own links', 'Admins manage links'],
  profiles: ['Users view linked profiles', 'Approved users create profiles', 'Admins update profiles', 'Admins delete profiles'],
  user_profiles: [
    'Users can view their own profile.',
    'Admins can view all profiles.',
    'Admins update profiles',
    'Users insert own profile',
  ],
};
const OLD_TRIGGERS = [
  ['update_financial_entries_updated_at', 'financial_entries'],
  ['update_profiles_updated_at', 'profiles'],
  ['update_user_profiles_updated_at', 'user_profiles'],
  ['trigger_first_user_admin', 'user_profiles'],
];

const drops = stmts.filter((s) => /^drop /.test(s));
const firstDrop = firstIndex(stmts, /^drop /);
const checkIndex = firstIndex(stmts, /^do \$\$ declare v_bad bigint;/);
const checks = bodyOf(stmts[checkIndex] ?? '');

describe('drop migration: shape', () => {
  it('sorts after the history and carry-forward migrations', () => {
    const name = DROP_MIGRATION.split('/').pop()!;
    expect(name > '20261220000000_carry_values_forward.sql').toBe(true);
    expect(name > HISTORY_MIGRATION.split('/').pop()!).toBe(true);
  });

  it('runs in one transaction: guards, the auth.users trigger, locks, checks, then drops', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[stmts.length - 1]).toBe('commit');
    expect(stmts.filter((s) => /^(begin|commit|rollback|start transaction|end)$/.test(s))).toHaveLength(2);
    expect(stmts[1]).toBe("set local lock_timeout = '10s'");
    expect(stmts[2]).toContain("to_regclass('public.family_members') is null");
    // auth.users is locked first, in the order a sign-up takes its locks.
    expect(stmts[3]).toBe('drop trigger if exists on_auth_user_created on auth.users');
    expect(stmts[4]).toContain("execute format('lock table %s in access exclusive mode',v_name)");
    expect(stmts[4]).toContain('lock table public.family_members,public.category_values in share mode');
    expect(checkIndex).toBe(5);
    expect(firstIndex(stmts.slice(4), /^drop /) + 4).toBe(6);
  });

  // Checked on the statements with their string literals kept, so text
  // inside an EXECUTE string is seen too.
  it('never uses CASCADE, never truncates, deletes or updates, even in a string', () => {
    const all = stmts.join(';\n');
    expect(all).not.toMatch(/\bcascade\b/);
    expect(all).not.toMatch(/\btruncate\b/);
    expect(all).not.toMatch(/\bdelete from\b/);
    expect(all).not.toMatch(/\bupdate public\./);
    expect(all).not.toMatch(/\balter table\b/);
  });

  it('runs one dynamic statement only, the lock', () => {
    const executes = [...stmts.join(';\n').matchAll(/\bexecute\s+([^;]*)/g)].map((m) => m[1]);
    expect(executes).toEqual(["format('lock table %s in access exclusive mode',v_name)"]);
  });

  it('drops only by exact name, each with if exists, so a second run is a no-op', () => {
    for (const d of drops) expect(d).toMatch(/^drop (table|function|trigger|policy) if exists /);
    expect(drops.every((d) => !/[%*]/.test(d))).toBe(true);
  });

  it('keeps the backups and never touches a new table', () => {
    expect(code).not.toMatch(/drop table[^;]*backup_20261213/);
    for (const t of ['families', 'family_members', 'category_values', 'holding_values', 'holdings']) {
      expect(drops.join(';')).not.toMatch(new RegExp(`public\\.${t}\\b`));
    }
  });
});

describe('drop migration: exactly the old objects', () => {
  it('drops the old sign-up trigger on auth.users, before anything else', () => {
    expect(stmts.indexOf('drop trigger if exists on_auth_user_created on auth.users')).toBe(firstDrop);
  });

  it.each(OLD_TRIGGERS)('drops trigger %s on %s', (trigger, table) => {
    expect(stmts).toContain(`drop trigger if exists ${trigger} on public.${table}`);
  });

  // Policy names are case-sensitive, and the statement helper lowercases
  // quoted names, so these read the file as written.
  const rawPolicyDrops = [...readRepoFile(DROP_MIGRATION).matchAll(/^drop policy if exists "([^"]+)" on public\.(\w+);$/gm)];

  it.each(Object.entries(OLD_POLICIES))('drops every policy on %s by its exact name', (table, names) => {
    expect(rawPolicyDrops.filter((m) => m[2] === table).map((m) => m[1]).sort()).toEqual([...names].sort());
  });

  it('the policy names match the old schema, as listed in the fixture', () => {
    const old = readRepoFile('__tests__/sql/fixtures/old-schema-policies.txt').trim().split('\n');
    expect(rawPolicyDrops.map((m) => `${m[2]}: ${m[1]}`).sort()).toEqual(old.sort());
  });

  /** The ('table', 'name') pairs of a VALUES or IN list that follows `after`, up to `until`. */
  function pairsIn(text: string, after: string, until: string): string[] {
    const at = text.indexOf(after);
    const part = text.slice(at, text.indexOf(until, at));
    return [...part.matchAll(/\('(\w+)', '([^']+)'\)/g)].map((m) => `${m[1]}: ${m[2]}`).sort();
  }
  const policyPairs = Object.entries(OLD_POLICIES).flatMap(([t, ns]) => ns.map((n) => `${t}: ${n}`)).sort();
  const triggerPairs = OLD_TRIGGERS.map(([trg, t]) => `${t}: ${trg}`).sort();

  it('the abort check allows exactly the policies and triggers it drops', () => {
    const raw = readRepoFile(DROP_MIGRATION);
    expect(pairsIn(raw, 'from pg_catalog.pg_policy p\n  where p.polrelid = any (v_old::oid[])', 'raise exception')).toEqual(policyPairs);
    expect(pairsIn(raw, 'from pg_catalog.pg_trigger t\n  where t.tgrelid = any (v_old::oid[]) and not t.tgisinternal', 'raise exception')).toEqual(triggerPairs);
  });

  it('the pre-check uses the same lists', () => {
    const raw = readRepoFile(DROP_VERIFY);
    expect(pairsIn(raw, 'named_policies(tbl, name) as (', '),\npresent')).toEqual(policyPairs);
    expect(pairsIn(raw, 'named_triggers(tbl, name) as (', '),\nnamed_policies')).toEqual(triggerPairs);
    const fns = [...raw.slice(raw.indexOf('old_functions(sig) as ('), raw.indexOf('named_triggers')).matchAll(/'public\.([^']+)'/g)].map((m) => m[1]);
    expect(fns).toEqual(OLD_FUNCTIONS);
  });

  it('drops the four tables, children first', () => {
    const tableDrops = drops.filter((d) => d.startsWith('drop table'));
    expect(tableDrops).toEqual(OLD_TABLES.map((t) => `drop table if exists public.${t}`));
  });

  it('drops the old functions after the tables, with their signatures', () => {
    const fnDrops = drops.filter((d) => d.startsWith('drop function'));
    expect(fnDrops).toEqual(OLD_FUNCTIONS.map((f) => `drop function if exists public.${f}`));
    const lastTable = stmts.lastIndexOf('drop table if exists public.user_profiles');
    expect(stmts.indexOf(fnDrops[0])).toBeGreaterThan(lastTable);
  });

  it('drops nothing else', () => {
    expect(drops).toHaveLength(1 + OLD_TRIGGERS.length + Object.values(OLD_POLICIES).flat().length + 4 + OLD_FUNCTIONS.length);
  });

  it('checks after the drops that every old object is gone', () => {
    const last = bodyOf(stmts[stmts.length - 2]);
    for (const t of OLD_TABLES) expect(last).toContain(`to_regclass('public.${t}') is not null`);
    for (const f of OLD_FUNCTIONS) expect(last).toContain(`to_regprocedure('public.${f}') is not null`);
    expect(last).toContain("t.tgname = 'on_auth_user_created'");
  });
});

describe('drop migration: the abort checks', () => {
  it('is safe to run twice: a run with everything gone only notes it', () => {
    expect(stmts[2]).toContain("raise notice 'The old tables are already dropped. Nothing to do.'");
    expect(stmts[2]).toContain("to_regprocedure('public.delete_own_account()') is null");
    expect(stmts[2]).toContain("raise exception 'Only one of profiles and financial_entries is there.");
    // Every check reads an old table only when it is still there.
    expect(checks).toContain("if to_regclass('public.financial_entries') is not null then");
    expect(checks).toContain("if to_regclass('public.user_profile_links') is not null then");
    expect(checks).toContain("if to_regclass('public.user_profiles') is not null then");
  });

  it('stops when a backup is missing for an old table still there', () => {
    expect(checks).toContain("if to_regclass('public.backup_20261213_' || v_name) is null then");
  });

  it('compares each old table\'s columns with its backup before its rows', () => {
    const cols = checks.indexOf('old tables have other columns than their backups');
    expect(cols).toBeGreaterThan(0);
    expect(cols).toBeLessThan(checks.indexOf('except all'));
  });

  it.each(['financial_entries', 'profiles'])('compares %s with its backup both ways', (t) => {
    expect(checks).toContain(
      `(table public.${t} except all table public.backup_20261213_${t}) union all(table public.backup_20261213_${t} except all table public.${t})`,
    );
  });

  it('allows only the expected user_profiles and link changes', () => {
    expect(checks).toContain('where exists(select 1 from public.backup_20261213_user_profiles b where b.id = n.id)');
    expect(checks).toContain('where exists(select 1 from auth.users u where u.id = b.id)');
    expect(checks).toContain('where exists(select 1 from auth.users u where u.id = b.user_id)');
  });

  it('checks every old value and every old per-profile, per-date total against the new tables', () => {
    const pairs = [...checks.matchAll(/\('(\w+)',fe\.(\w+)\)/g)].map((p) => `${p[1]}=${p[2]}`);
    expect(pairs).toEqual(categoriesFromTypes().map((c) => `${c}=${c}`));
    expect(checks).toContain('except all select m.legacy_profile_id,cv.value_date,cv.category,cv.value_paise::numeric');
    expect(checks).toContain('where m.legacy_profile_id = fe.profile_id and cv.value_date = fe.entry_date');
    expect(checks).toContain('<> coalesce(n.paise,0)');
    expect(checks).toContain('(select count(*) from public.family_members m where m.legacy_profile_id = p.id) <> 1');
  });

  it('stops when anything outside the old objects depends on them', () => {
    expect(checks).toContain('from pg_catalog.pg_depend d where d.refobjid = any(v_old::oid[])');
    expect(checks).toContain("d.refclassid = 'pg_catalog.pg_proc'::regclass");
    expect(checks).toContain('p.prosrc ~*');
    const names = /p\.prosrc ~\* '\\m\(([^)]*)\)\\M'/.exec(checks)![1].split('|').sort();
    expect(names).toEqual(
      ['user_profiles', 'user_profile_links', 'financial_entries', 'public\\.profiles',
       ...OLD_FUNCTIONS.map((f) => f.replace(/\(.*$/, ''))].sort(),
    );
    expect(checks).toContain('from pg_catalog.pg_trigger t where t.tgrelid = any(v_old::oid[]) and not t.tgisinternal');
    expect(checks).toContain('from pg_catalog.pg_policy p where p.polrelid = any(v_old::oid[])');
  });

  it('every abort message carries counts only and says nothing changed', () => {
    const messages = raiseMessages(readRepoFile(DROP_MIGRATION));
    expect(messages.length).toBeGreaterThanOrEqual(14);
    for (const m of messages) expect(m).toMatch(/Nothing was changed\.$/);
    for (const a of raiseArguments(readRepoFile(DROP_MIGRATION))) expect(a).toMatch(/^v_(bad|name)$/);
  });
});

describe('fresh install and the rest of the repo', () => {
  const md = readRepoFile(DROP_ROLLBACK);

  it('DB_Setup.sql never creates an old table or function', () => {
    const setup = withoutStrings(statementsOf(SETUP_FILE).join(';\n'));
    for (const t of OLD_TABLES) expect(setup).not.toMatch(new RegExp(`\\bpublic\\.${t}\\b|create table (if not exists )?${t}\\b`));
    for (const f of ['handle_new_user', 'set_first_user_as_admin', 'delete_own_account', 'has_edit_permission', 'is_admin(', 'update_updated_at_column']) {
      expect(setup).not.toContain(`function public.${f}`);
    }
    expect(setup).not.toContain('on_auth_user_created');
  });

  it('the old schema folder is gone', () => {
    expect(repoFileExists('sql/database-setup.sql')).toBe(false);
    expect(repoFileExists('sql')).toBe(false);
  });

  it('the verify file starts with the pre-check, which shows row counts only', () => {
    const v = statementsOf(DROP_VERIFY);
    expect(v).toHaveLength(2);
    expect(v[0]).toContain('select kind,object,row_count,what_happens from items');
    expect(v[0]).toContain("query_to_xml(format('select count(*) as c from %s',p.rel::regclass)");
    // The pre-check reads no column of an old table, only counts. The text
    // of its dynamic queries is checked too.
    expect(v[0]).not.toMatch(/\bfe\.|\bup\.|\bemail\b|\bamount\b|select \* from public\.(financial_entries|profiles|user_profiles)/);
    for (const q of [...v[0].matchAll(/query_to_xml\(\s*'([^']*)'(?:\s*\|\|\s*'([^']*)')?/g)]) {
      expect(`${q[1]} ${q[2] ?? ''}`).toMatch(/^select count\(\*\) as c from /);
    }
    expect(v[1]).toContain("select 'all checks',bool_and(ok),1 from checks");
  });

  it('the rollback note says how to back up before the drop and how to restore', () => {
    for (const heading of [
      '## Before the drop: take a backup',
      '### Option 1. A Supabase backup',
      '### Option 2. A CSV export of each old table',
      '### Option 3. A pg_dump of the old tables and the backups',
      '## Then run the drop',
      '## Put the old tables back',
    ]) {
      expect(md).toContain(heading);
    }
    expect(md.indexOf('## Before the drop')).toBeLessThan(md.indexOf('## Then run the drop'));
  });

  // The restore SQL in the note. A restore must never bring back the old
  // sign-up trigger or policies, and its tables are locked down before any
  // row goes in.
  const sqlBlocks = [...md.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1].toLowerCase());
  const stepA = sqlBlocks[sqlBlocks.findIndex((b) => b.includes('create table public.financial_entries'))] ?? '';

  it('step A makes the tables with no trigger, policy, function or auth.users link', () => {
    expect(stepA).toContain('create table public.user_profiles');
    expect(stepA).not.toMatch(/create (or replace )?(trigger|policy|function)|auth\.|references auth|on delete cascade|\bgrant\b/);
    expect(md).not.toMatch(/database-setup\.sql|pg_restore/);
  });

  it('step A locks every table down before it commits', () => {
    for (const t of ['user_profiles', 'profiles', 'user_profile_links', 'financial_entries']) {
      expect(stepA).toContain(`alter table public.${t} enable row level security;`);
    }
    expect(stepA).toMatch(/revoke all on table public\.user_profiles,\s*public\.profiles,\s*public\.user_profile_links,\s*public\.financial_entries\s+from public,\s*anon,\s*authenticated,\s*service_role;\s*commit;\s*$/);
  });

  it('every restore insert names its columns', () => {
    const inserts = sqlBlocks.join('\n').match(/insert into public\.\w+[^;]*/g) ?? [];
    expect(inserts.length).toBe(4);
    for (const i of inserts) expect(i).toMatch(/^insert into public\.\w+ \(/);
    expect(sqlBlocks.join('\n')).not.toMatch(/select \* from/);
  });

  it('a restored backup is locked down in the same transaction as its rows', () => {
    expect(md).toContain('--single-transaction -f old_backups.sql -f lock_backups.sql');
    const lock = sqlBlocks.find((b) => b.includes('backup_20261213_financial_entries enable row level security')) ?? '';
    expect(lock).toMatch(/from public,\s*anon,\s*authenticated,\s*service_role;\s*$/);
    expect(lock).not.toMatch(/\b(begin|commit);/);
  });
});
