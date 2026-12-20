/**
 * Static checks on the US stocks typed-on migration (no Postgres server runs
 * here, so the SQL is read as text). They check that it adds one empty
 * column, fills it only from the dollars already saved, adds its check,
 * compares every member's total per day before and after, and replaces
 * save_holding_values with the same signature. Running the SQL against a real
 * server is not covered here.
 */
import {
  TYPED_ON_MIGRATION,
  TYPED_ON_ROLLBACK,
  TYPED_ON_VERIFY,
  USD_MIGRATION,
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

const stmts = statementsOf(TYPED_ON_MIGRATION);
const fn = functionStmt(stmts, 'save_holding_values');
const fnBody = bodyOf(fn);
const steps = splitStatements(bodyOf(stmts[2])).map(normalize);

describe('US stocks typed-on migration', () => {
  it('runs in one transaction, after the dollars migration', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[1]).toContain("a.attname = 'usd_cents'");
    expect(stmts.slice(2, -1)).toHaveLength(2);
    expect(stmts[3].startsWith('create or replace function public.save_holding_values(')).toBe(true);
    expect(stmts[stmts.length - 1]).toBe('commit');
    expect(withoutStrings(stmts.join(';\n'))).not.toMatch(/\b(temporary|temp)\b/);
  });

  it('adds the column, fills it, then adds the check, between the two totals', () => {
    const at = (re: RegExp) => steps.findIndex((s) => re.test(s));
    const before = at(/into v_before/);
    const add = at(/^alter table public\.holding_values add column if not exists usd_typed_on date$/);
    const fill = at(/update public\.holding_values v set usd_typed_on = f\.typed_on/);
    const check = at(/^alter table public\.holding_values drop constraint if exists holding_values_usd_typed_on_check,add constraint/);
    const after = at(/into v_after/);
    expect([before, add, fill, check, after].every((i) => i > -1)).toBe(true);
    expect(before < add && add < fill && fill < check && check < after).toBe(true);
    expect(steps.join(';')).toContain('if v_before is distinct from v_after then raise exception');
  });

  it('the fill writes only the new column, on rows that have dollars', () => {
    const fill = steps.find((s) => s.includes('update public.holding_values v')) as string;
    expect(fill).toContain('where r.usd_cents is not null');
    expect(fill).toMatch(/set usd_typed_on = f\.typed_on from firsts f where v\.id = f\.id and v\.usd_typed_on is null$/);
    const outside = withoutStrings(stmts.filter((s) => s !== fn && s !== stmts[2]).join(';\n'));
    expect(outside).not.toMatch(/\b(truncate|grant|revoke|update|delete|insert|copy|merge)\b/);
  });

  it('the check ties the typed-on day to the dollars', () => {
    const check = steps.find((s) => s.includes('add constraint holding_values_usd_typed_on_check')) as string;
    expect(check).toContain('usd_cents is null and usd_typed_on is null');
    expect(check).toContain('usd_cents is not null and usd_typed_on is not null and usd_typed_on <= value_date');
  });

  it('keeps the signature of the function it replaces', () => {
    const head = (s: string) => s.slice(0, s.indexOf(' as $$'));
    expect(head(fn)).toBe(head(functionStmt(statementsOf(USD_MIGRATION), 'save_holding_values')));
    expect(fn).toContain('security invoker');
    expect(fn).toContain("set search_path = ''");
  });

  it("saves the typed-on day and rewrites only later copies of that day's or older dollars of the same holding", () => {
    expect(fnBody).toContain('if v_typed_on > p_date then');
    expect(fnBody).toContain('v_typed_on := p_date');
    expect(fnBody).toContain('usd_typed_on = excluded.usd_typed_on');
    const rewrite = fnBody.slice(fnBody.indexOf('if v_usd is not null and v_typed_on = p_date then'));
    expect(rewrite).toContain('value_paise = round(v_usd::numeric * h.fx_rate_micros / 1000000)');
    expect(rewrite).toContain('h.holding_id = v_holding and h.member_id = p_member and h.value_date > p_date');
    expect(rewrite).toContain('h.usd_cents is not null and h.usd_typed_on <= p_date');
    // Every check, the ownership one included, comes before the first write.
    expect(fnBody.indexOf('h.member_id = p_member')).toBeLessThan(fnBody.indexOf('insert into'));
  });

  it('error messages are plain', () => {
    for (const m of raiseMessages(readRepoFile(TYPED_ON_MIGRATION))) expect(m).not.toMatch(/[;\u2013\u2014]|--/);
  });
});

describe('verify and rollback for the typed-on migration', () => {
  it('verify only reads and ends with all checks', () => {
    const v = statementsOf(TYPED_ON_VERIFY);
    for (const s of v) expect(s).toMatch(/^(with|select) /);
    expect(withoutStrings(v.join(';\n'))).not.toMatch(
      /\b(insert|update|delete|merge|truncate|drop|create|alter|grant|revoke|lock|copy|call|do|begin|commit|set|reset)\b/,
    );
    expect(v[v.length - 1]).toContain("select 'all checks',bool_and(ok),1 from checks");
  });

  it('rollback puts back the exact dollars function and drops the column', () => {
    const md = readRepoFile(TYPED_ON_ROLLBACK);
    expect(markdownProse(md)).not.toMatch(/[\u2013\u2014;]|--/);
    expect(md).toContain('No tool runs it as a migration.');
    const start = md.indexOf('```sql');
    const rolled = splitStatements(md.slice(start + 6, md.indexOf('```', start + 6))).map(normalize);
    expect(functionStmt(rolled, 'save_holding_values')).toBe(functionStmt(statementsOf(USD_MIGRATION), 'save_holding_values'));
    expect(rolled).toContain('alter table public.holding_values drop column if exists usd_typed_on');
    expect(rolled[0]).toBe('begin');
    expect(rolled[rolled.length - 1]).toBe('commit');
  });
});
