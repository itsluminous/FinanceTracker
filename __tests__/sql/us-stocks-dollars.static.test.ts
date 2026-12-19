/**
 * Static checks on the US stocks dollars migration (no Postgres server runs
 * here, so the SQL is read as text). They check that the migration only adds
 * three empty columns and a check, replaces save_holding_values with the same
 * signature, compares every member's total per day before and after, and
 * that the verify script and rollback note follow the house rules. Running
 * the SQL against a real server is not covered here.
 */
import {
  CARRY_MIGRATION,
  USD_MIGRATION,
  USD_ROLLBACK,
  USD_VERIFY,
  bodyOf,
  functionStmt,
  markdownProse,
  normalize,
  raiseMessages,
  readRepoFile,
  splitStatements,
  statementsOf,
  withoutStrings,
} from './sql-test-helpers';

const stmts = statementsOf(USD_MIGRATION);
const code = withoutStrings(stmts.join(';\n'));
const fn = functionStmt(stmts, 'save_holding_values');
const fnBody = bodyOf(fn);
const alters = splitStatements(bodyOf(stmts[2]))
  .map(normalize)
  .filter((s) => s.startsWith('alter table public.holding_values'));

describe('US stocks dollars migration', () => {
  it('runs in one transaction with a check that the schema is there first', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[1].startsWith('do $$')).toBe(true);
    expect(stmts[1]).toContain("to_regclass('public.holding_values') is null");
    expect(stmts[stmts.length - 1]).toBe('commit');
  });

  it('adds the columns and check in one statement that compares totals, then replaces one function', () => {
    const body = stmts.slice(2, -1);
    expect(body).toHaveLength(2);
    expect(body[0].startsWith('do $$')).toBe(true);
    expect(body[1].startsWith('create or replace function public.save_holding_values(')).toBe(true);
    // No temporary table: an editor that runs each statement on its own
    // would lose it between statements.
    expect(code).not.toMatch(/\b(temporary|temp)\b/);
    expect(alters).toEqual([
      'alter table public.holding_values add column if not exists usd_cents bigint,add column if not exists fx_rate_micros bigint,add column if not exists fx_rate_date date',
      expect.stringMatching(/^alter table public\.holding_values drop constraint if exists holding_values_usd_check,add constraint holding_values_usd_check check\(/),
    ]);
  });

  it('lists the totals per member and day before and after the alters, and stops on a difference', () => {
    const steps = splitStatements(bodyOf(stmts[2])).map(normalize);
    const before = steps.findIndex((s) => s.includes('into v_before'));
    const after = steps.findIndex((s) => s.includes('into v_after'));
    const firstAlter = steps.findIndex((s) => s.startsWith('alter table'));
    expect(before).toBeGreaterThan(-1);
    expect(before).toBeLessThan(firstAlter);
    expect(after).toBeGreaterThan(firstAlter + 1);
    for (const i of [before, after]) {
      expect(steps[i]).toContain('group by x.member_id,x.value_date');
      expect(steps[i]).toContain('from public.holding_values v union all select c.member_id,c.value_date,c.value_paise from public.category_values c');
    }
    expect(steps.join(';')).toContain('if v_before is distinct from v_after then raise exception');
  });

  it('changes and deletes no row and drops nothing but its own check', () => {
    // The save function itself writes holding_values when the app calls it, so
    // it is left out. Everything else the file runs writes no row.
    const outsideFn = withoutStrings(stmts.filter((s) => s !== fn).join(';\n'));
    expect(outsideFn).not.toMatch(/\b(truncate|grant|revoke|update|delete|insert|copy|merge)\b/);
    const drops = [...code.matchAll(/\bdrop\b[^,;]*/g)].map((m) => m[0]);
    expect(drops).toEqual(['drop constraint if exists holding_values_usd_check']);
  });

  it('keeps the same signature as the function it replaces, so the grants still apply', () => {
    const head = (s: string) => s.slice(0, s.indexOf(' as $$'));
    expect(head(fn)).toBe(head(functionStmt(statementsOf(CARRY_MIGRATION), 'save_holding_values')));
  });

  it('the check ties value_paise to cents times the rate, rounded to the paisa', () => {
    const check = alters[1];
    expect(check).toContain('usd_cents is null and fx_rate_micros is null and fx_rate_date is null');
    expect(check).toContain('fx_rate_date <= value_date');
    expect(check).toContain('value_paise = round(usd_cents::numeric * fx_rate_micros / 1000000)');
  });

  it('save_holding_values checks the dollar fields and keeps them to US stocks', () => {
    expect(fnBody).toContain("(v_item ->> 'usd_cents') !~ '^[0-9]{1,15}$'");
    expect(fnBody).toContain("(v_item ->> 'fx_rate_micros') !~ '^[1-9][0-9]{0,11}$'");
    expect(fnBody).toContain('if v_rate_date > p_date then');
    expect(fnBody).toContain("<> round(v_usd::numeric * v_rate / 1000000)");
    expect(fnBody).toContain("h.category = 'us_stocks'");
    // The ownership check comes before the US stocks check and before any write.
    const own = fnBody.indexOf('h.member_id = p_member');
    expect(own).toBeGreaterThan(-1);
    expect(own).toBeLessThan(fnBody.indexOf("h.category = 'us_stocks'"));
    expect(fnBody.indexOf('public.is_own_member(p_member)')).toBeLessThan(fnBody.indexOf('insert into'));
    expect(fnBody).toContain('usd_cents = excluded.usd_cents');
    expect(fnBody).toContain('fx_rate_date = excluded.fx_rate_date');
    expect(fn).toContain('security invoker');
    expect(fn).toContain("set search_path = ''");
  });

  it('error messages are plain: no semicolon, dash pair, em dash or en dash', () => {
    const msgs = raiseMessages(readRepoFile(USD_MIGRATION));
    expect(msgs.length).toBeGreaterThan(10);
    for (const m of msgs) expect(m).not.toMatch(/[;\u2013\u2014]|--/);
  });
});

describe('verify for the US stocks dollars migration', () => {
  const v = statementsOf(USD_VERIFY);

  it('holds only queries and never writes', () => {
    expect(v.length).toBeGreaterThan(0);
    for (const s of v) expect(s).toMatch(/^(with|select) /);
    expect(withoutStrings(v.join(';\n'))).not.toMatch(
      /\b(insert|update|delete|merge|truncate|drop|create|alter|grant|revoke|lock|copy|call|do|begin|commit|set|reset)\b/,
    );
  });

  it('checks the columns, the totals per member and day, and that old rows have no dollars', () => {
    const all = v.join('\n');
    expect(all).toContain("'the three new columns can be empty'");
    expect(all).toContain("'every member''s holdings total per day matches the total worked out from the dollars'");
    expect(all).toContain("'no row has a dollar value right after the migration'");
    expect(all).toContain("'save_holding_values keeps the same arguments'");
  });

  it('ends with the all checks row', () => {
    expect(v[v.length - 1]).toContain("select 'all checks',bool_and(ok),1 from checks");
  });
});

describe('rollback for the US stocks dollars migration', () => {
  const md = readRepoFile(USD_ROLLBACK);

  it('reads plainly, says it runs by hand and warns that dollars are lost', () => {
    expect(markdownProse(md)).not.toMatch(/[\u2013\u2014;]|--/);
    expect(md).toContain('No tool runs it as a migration.');
    expect(md).toContain('Every dollar amount and rate saved since the migration is lost.');
  });

  it('puts back the exact function from the carry-forward migration and removes the columns', () => {
    const at = md.indexOf('## Put the old function back');
    const start = md.indexOf('```sql', at);
    const sql = md.slice(start + 6, md.indexOf('```', start + 6));
    const rolled = splitStatements(sql).map(normalize);
    expect(functionStmt(rolled, 'save_holding_values')).toBe(
      functionStmt(statementsOf(CARRY_MIGRATION), 'save_holding_values'),
    );
    expect(rolled).toContain('alter table public.holding_values drop constraint if exists holding_values_usd_check');
    expect(rolled).toContain(
      'alter table public.holding_values drop column if exists usd_cents,drop column if exists fx_rate_micros,drop column if exists fx_rate_date',
    );
    expect(rolled[0]).toBe('begin');
    expect(rolled[rolled.length - 1]).toBe('commit');
  });
});
