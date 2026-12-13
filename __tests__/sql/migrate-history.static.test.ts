/**
 * Static checks on the history migration (no Postgres server runs here, so
 * the SQL is read as text). The migration must back up every old table before
 * it writes, copy every non-zero amount as exact paise, abort on any count or
 * total difference, make the old tables read-only, and never drop or delete.
 * Whether the checks really pass and abort on a real database is not covered
 * here.
 */
import {
  HISTORY_MIGRATION,
  bodyOf,
  categoriesFromTypes,
  firstIndex,
  raiseArguments,
  raiseMessages,
  readRepoFile,
  statementsOf,
  withoutStrings,
} from './sql-test-helpers';

const stmts = statementsOf(HISTORY_MIGRATION);
const code = withoutStrings(stmts.join(';\n'));
const OLD_TABLES = ['user_profiles', 'profiles', 'user_profile_links', 'financial_entries'];
const categories = categoriesFromTypes();

const copyIndex = firstIndex(stmts, /^do \$\$ declare v_admin uuid;/);
const copy = bodyOf(stmts[copyIndex] ?? '');
const checkIndex = firstIndex(stmts, /^do \$\$ declare v_family uuid;/);
const checks = bodyOf(stmts[checkIndex] ?? '');

/** The ('name', fe.col) pairs of each cross join lateral values list in text. */
function lateralPairs(text: string): string[][] {
  return [...text.matchAll(/cross join lateral\(values(.*?)\) as c\(category,amount\)/g)].map((m) =>
    [...m[1].matchAll(/\('(\w+)',fe\.(\w+)\)/g)].map((p) => `${p[1]}=${p[2]}`),
  );
}

describe('history migration: shape', () => {
  it('runs in one transaction, checks versions first, then locks', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[stmts.length - 1]).toBe('commit');
    expect(stmts.filter((s) => /^(begin|commit|rollback|start transaction|end)$/.test(s))).toHaveLength(2);
    expect(stmts[1]).toMatch(/^do \$\$ begin if current_setting\('server_version_num'\)::integer < 150000 then/);
    expect(stmts[1]).toContain("to_regprocedure('public.family_daily_totals(uuid,uuid[],date,date)') is null");
    expect(stmts[1]).toContain("to_regclass('public.backup_20261213_financial_entries') is not null");
    expect(stmts[1]).toContain('exists(select 1 from public.families)');
    expect(stmts[2]).toBe("set local lock_timeout = '10s'");
    expect(stmts[3]).toBe(
      'lock table public.user_profiles,public.profiles,public.user_profile_links,public.financial_entries in exclusive mode',
    );
    expect(stmts[4]).toMatch(/^lock table public\.families,public\.family_members,public\.category_values/);
  });

  it('checks every amount is a whole number of paise before it writes', () => {
    expect(stmts[5]).toContain('where c.amount is not null and c.amount * 100 <> trunc(c.amount * 100)');
    expect(5).toBeLessThan(copyIndex);
  });

  it('never drops, truncates, deletes or updates anything', () => {
    expect(code).not.toMatch(/\bdrop\b/);
    expect(code).not.toMatch(/(?<!on )\bdelete from\b/);
    expect(code).not.toMatch(/\bupdate public\./);
    expect(stmts.filter((s) => /\btruncate\b/.test(withoutStrings(s)) && !s.startsWith('revoke '))).toEqual([]);
  });

  it.each(OLD_TABLES)('backs up %s before the copy, readable only by the owner', (t) => {
    const backup = firstIndex(stmts, new RegExp(`^create table public\\.backup_20261213_${t} as table public\\.${t}$`));
    expect(backup).toBeGreaterThan(5);
    expect(backup).toBeLessThan(copyIndex);
    expect(stmts).toContain(`alter table public.backup_20261213_${t} enable row level security`);
    expect(stmts).toContain(`revoke all on table public.backup_20261213_${t} from public,anon,authenticated,service_role`);
  });

  it('makes the old tables read-only for every API role, without dropping them', () => {
    expect(stmts).toContain(
      'revoke insert,update,delete,truncate,references,trigger on table public.user_profiles,public.profiles,public.user_profile_links,public.financial_entries from public,anon,authenticated,service_role',
    );
    expect(checks).toContain("has_table_privilege('authenticated','public.financial_entries','INSERT')");
  });

  it('runs its row checks last, right before commit', () => {
    expect(checkIndex).toBe(stmts.length - 2);
    expect(checkIndex).toBeGreaterThan(copyIndex);
  });

  it('error messages carry counts only and are plain', () => {
    const sql = readRepoFile(HISTORY_MIGRATION);
    const msgs = raiseMessages(sql);
    expect(msgs.length).toBeGreaterThan(10);
    for (const m of msgs) {
      expect(m).not.toMatch(/[;\u2013\u2014]|--/);
      expect(m).toMatch(/Nothing was changed\.$/);
    }
    // The only values a message ever shows are counts.
    const args = raiseArguments(sql);
    expect(args.length).toBeGreaterThan(0);
    for (const a of args) expect(a).toMatch(/^v_bad$/);
  });
});

describe('history migration: the copy', () => {
  it('makes one family with the earliest old admin as its active first admin', () => {
    expect(copy).toContain(
      "from public.user_profiles up where up.role = 'admin' order by up.approved_at asc nulls last,up.created_at asc nulls last,up.id limit 1;",
    );
    expect(copy).toContain('insert into public.families(id,name,created_by) values(v_family,');
    expect(copy).toMatch(/insert into public\.family_members\(family_id,invited_email,user_id,display_name,level,status\) values\(v_family,v_email,v_admin,.*'admin','active'\);/);
  });

  it('adds one placeholder per old profile, remembering the profile id', () => {
    expect(copy).toContain(
      "insert into public.family_members(family_id,display_name,level,status,legacy_profile_id,created_at) select v_family,btrim(p.name),'member','placeholder',p.id,coalesce(p.created_at,now()) from public.profiles p;",
    );
  });

  it('does not turn user_profile_links into access', () => {
    expect(copy).not.toContain('user_profile_links');
  });

  it('copies each non-zero amount as exact paise, source migrated', () => {
    expect(copy).toContain(
      "select m.id,fe.entry_date,c.category,(c.amount * 100)::bigint,'migrated',",
    );
    expect(copy).toContain('join public.family_members m on m.legacy_profile_id = fe.profile_id');
    expect(copy).toContain('where c.amount is not null and c.amount <> 0;');
    expect(code).not.toMatch(/\bround\(|::(float|real|double)/);
  });

  it('maps every lib/types.ts category to its own old column, in the copy and in the checks', () => {
    const lists = lateralPairs(stmts.join(';\n'));
    expect(lists).toHaveLength(3); // the copy, then the value check in both directions
    for (const l of lists) expect(l).toEqual(categories.map((c) => `${c}=${c}`));
    // The count-only lists name every column once.
    for (const m of stmts.join(';\n').matchAll(/cross join lateral\(values(\(fe\.\w+\)(?:,\(fe\.\w+\))*)\) as c\(amount\)/g)) {
      expect([...m[1].matchAll(/fe\.(\w+)/g)].map((x) => x[1])).toEqual(categories);
    }
  });
});

describe('history migration: row checks abort on any difference', () => {
  it('compares every old table with its backup', () => {
    for (const t of OLD_TABLES) {
      expect(checks).toContain(`(select count(*) from public.${t}) <>(select count(*) from public.backup_20261213_${t})`);
      expect(checks).toContain(`(table public.${t} except all table public.backup_20261213_${t})`);
      expect(checks).toContain(`(table public.backup_20261213_${t} except all table public.${t})`);
    }
  });

  it('counts the family, its admin and one placeholder per profile', () => {
    expect(checks).toContain('if(select count(*) from public.families) <> 1 then raise exception');
    expect(checks).toContain('(select count(*) from public.family_members m where m.family_id = v_family) <> v_profiles + 1');
    expect(checks).toContain("m.display_name = btrim(p.name)) <> v_profiles then raise exception");
  });

  it('counts copied values against non-zero old values', () => {
    expect(checks).toMatch(/if\(select count\(\*\) from public\.category_values\) <>\(select count\(\*\) from public\.financial_entries fe cross join lateral/);
    expect(checks).toContain("exists(select 1 from public.category_values cv where cv.source <> 'migrated')");
  });

  it('compares each value exactly in numeric, both ways', () => {
    expect(checks).toContain("c.amount * 100 as paise from public.financial_entries fe");
    expect(checks).toContain('except all select m.legacy_profile_id,cv.value_date,cv.category,cv.value_paise::numeric');
    expect(checks).toContain('except all select fe.profile_id,fe.entry_date,c.category,c.amount * 100 from');
  });

  it('compares the old total_assets per profile and date with the new sum in paise', () => {
    expect(checks).toContain('coalesce(fe.total_assets,coalesce(fe.direct_equity,0)');
    expect(checks).toContain('full outer join(select m.legacy_profile_id as profile_id,cv.value_date as entry_date,sum(cv.value_paise) as paise');
    expect(checks).toContain('where coalesce(o.paise,0) <> coalesce(n.paise,0)');
    for (const c of categories) expect(checks).toContain(`coalesce(fe.${c},0)`);
  });

  it('raises after every check, so a difference aborts the transaction', () => {
    const raises = [...checks.matchAll(/raise exception 'History migration stopped: ([^']*)'/g)].map((m) => m[1]);
    expect(raises).toEqual([
      'old row counts differ from the backups. Nothing was changed.',
      '% financial_entries rows differ from the backup. Nothing was changed.',
      '% profile or user rows differ from the backups. Nothing was changed.',
      'expected exactly one family. Nothing was changed.',
      'member counts are off. Nothing was changed.',
      'the number of copied values is off. Nothing was changed.',
      '% values differ from the old ones. Nothing was changed.',
      '% profile totals by date differ. Nothing was changed.',
      'the old tables are still writable. Nothing was changed.',
    ]);
    expect(checks.match(/raise exception/g)).toHaveLength(raises.length);
    // Each counted check raises when its count is above zero.
    expect(checks.match(/if v_bad > 0 then raise exception/g)).toHaveLength(4);
    expect(checks).not.toMatch(/raise (notice|warning)/);
    expect(checks).not.toMatch(/\bexception when\b/);
  });
});
