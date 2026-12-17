/**
 * Static checks on the carry-forward migration (no Postgres server runs here,
 * so the SQL is read as text). They check that the migration only replaces
 * the two functions and adds 0 rows, keeps them running as the caller, and
 * that the verify script and rollback note follow the house rules. Running
 * the SQL against a real server is not covered here.
 */
import {
  CARRY_MIGRATION,
  CARRY_ROLLBACK,
  CARRY_VERIFY,
  SCHEMA_MIGRATION,
  bodyOf,
  categoriesFromTypes,
  functionStmt,
  inList,
  markdownProse,
  normalize,
  readRepoFile,
  splitStatements,
  statementsOf,
  withoutStrings,
} from './sql-test-helpers';

const stmts = statementsOf(CARRY_MIGRATION);
const code = withoutStrings(stmts.join(';\n'));

describe('carry-forward migration', () => {
  it('runs in one transaction with a check that the schema is there first', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[1].startsWith('do $$')).toBe(true);
    expect(stmts[1]).toContain("to_regclass('public.category_values') is null");
    expect(stmts[stmts.length - 1]).toBe('commit');
  });

  it('only replaces the two save functions and family_daily_totals and inserts 0 rows', () => {
    const body = stmts.slice(2, -1);
    expect(body).toHaveLength(4);
    expect(body[0].startsWith('create or replace function public.save_category_values(')).toBe(true);
    expect(body[1].startsWith('create or replace function public.save_holding_values(')).toBe(true);
    expect(body[2].startsWith('insert into public.category_values')).toBe(true);
    expect(body[3].startsWith('create or replace function public.family_daily_totals(')).toBe(true);
    expect(code).not.toMatch(/\b(drop|truncate|alter|grant|revoke|update public\.|delete)\b/);
  });

  it('keeps the same signatures as the schema migration, so the grants still apply', () => {
    const schema = statementsOf(SCHEMA_MIGRATION);
    for (const name of ['save_category_values', 'save_holding_values', 'family_daily_totals']) {
      const head = (s: string) => s.slice(0, s.indexOf(' as $$'));
      expect(head(functionStmt(stmts, name))).toBe(head(functionStmt(schema, name)));
    }
  });

  it('save_category_values keeps a 0 as a row and still checks the caller owns the member', () => {
    const b = bodyOf(functionStmt(stmts, 'save_category_values'));
    expect(b).not.toContain('delete');
    expect(b).not.toContain('if v_paise = 0');
    expect(b.indexOf('public.is_own_member(p_member)')).toBeGreaterThan(-1);
    expect(b.indexOf('public.is_own_member(p_member)')).toBeLessThan(b.indexOf('insert into'));
    expect(inList(b, 'if v_key not in(')).toEqual(categoriesFromTypes());
  });

  it('only a bank account can go below 0, and save_holding_values changes nothing else', () => {
    expect(bodyOf(functionStmt(stmts, 'save_category_values'))).toContain("!~ '^[0-9]{1,18}$'");
    const b = bodyOf(functionStmt(stmts, 'save_holding_values'));
    const guard = b.indexOf("if(v_item ->> 'value_paise')::bigint < 0 and not exists(select 1 from public.holdings h where h.id = v_holding and h.kind in('savings','current','account')) then raise exception 'Only a bank account can be below 0.'");
    expect(guard).toBeGreaterThan(b.indexOf('One of the holdings is not yours.'));
    expect(guard).toBeLessThan(b.indexOf('insert into public.holding_values'));
    // The bank kinds are the ones a refresh may save below 0.
    expect(readRepoFile('lib/refresh/types.ts')).toContain("balances: ['savings', 'current', 'account']");
    const schema = statementsOf(SCHEMA_MIGRATION);
    const withoutGuard = (x: string) => x.replace(/ if\(v_item ->> 'value_paise'\)::bigint < 0 and .*?Only a bank account can be below 0\.' using errcode = '22023'; end if;/, () => '');
    expect(withoutGuard(functionStmt(stmts, 'save_holding_values'))).toBe(functionStmt(schema, 'save_holding_values'));
  });

  it('every function runs as the caller with an empty search_path', () => {
    for (const name of ['save_category_values', 'save_holding_values', 'family_daily_totals']) {
      const s = functionStmt(stmts, name);
      expect(s).toContain('security invoker');
      expect(s).toContain("set search_path = ''");
      expect(s).not.toContain('security definer');
    }
  });

  it('the backfill adds only 0 rows marked migrated and never overwrites a saved value', () => {
    const ins = stmts.find((s) => s.startsWith('insert into public.category_values')) as string;
    expect(ins).toContain("select d.member_id,d.value_date,k.category,0,'migrated'");
    expect(ins).toMatch(/on conflict\(member_id,value_date,category\) do nothing$/);
    expect(ins).toContain('k.first_date < d.value_date');
  });

  it('family_daily_totals takes each value at its latest date on or before the day', () => {
    const b = bodyOf(functionStmt(stmts, 'family_daily_totals'));
    expect(b).toContain('where v.holding_id = h.id and v.value_date <= d.value_date order by v.value_date desc limit 1');
    expect(b).toContain('where c.member_id = d.member_id and c.value_date <= d.value_date order by c.category,c.value_date desc');
    expect(b).toContain('where m.family_id = p_family and m.deleted_at is null');
    expect(b).toMatch(/not exists\(select 1 from held where held\.member_id = typed\.member_id/);
  });
});

describe('verify for the carry-forward migration', () => {
  const v = statementsOf(CARRY_VERIFY);

  it('holds only queries and never writes', () => {
    expect(v.length).toBeGreaterThan(0);
    for (const s of v) expect(s).toMatch(/^(with|select) /);
    expect(withoutStrings(v.join(';\n'))).not.toMatch(
      /\b(insert|update|delete|merge|truncate|drop|create|alter|grant|revoke|lock|copy|call|do|begin|commit|set|reset)\b/,
    );
  });

  it('checks the rules for amounts below 0', () => {
    expect(v.join('\n')).toContain("'save_category_values refuses a negative amount'");
    expect(v.join('\n')).toContain("'save_holding_values lets only a bank account go below 0'");
  });

  it('ends with the all checks row', () => {
    expect(v[v.length - 1]).toContain("select 'all checks',bool_and(ok),1 from checks");
  });
});

describe('rollback for the carry-forward migration', () => {
  const md = readRepoFile(CARRY_ROLLBACK);

  it('reads plainly and says it runs by hand', () => {
    expect(markdownProse(md)).not.toMatch(/[\u2013\u2014;]|--/);
    expect(md).toContain('No tool runs it as a migration.');
  });

  it('puts back the exact functions from the schema migration', () => {
    const sql = md.slice(md.indexOf('```sql'), md.indexOf('```', md.indexOf('```sql') + 6)).replace('```sql', '');
    const back = statementsOf(SCHEMA_MIGRATION);
    const rolled = splitStatements(sql).map(normalize);
    for (const name of ['save_category_values', 'save_holding_values', 'family_daily_totals']) {
      expect(functionStmt(rolled, name)).toBe(functionStmt(back, name));
    }
    expect(rolled).toContain('delete from public.category_values where value_paise = 0');
    expect(rolled[0]).toBe('begin');
    expect(rolled[rolled.length - 1]).toBe('commit');
  });
});
