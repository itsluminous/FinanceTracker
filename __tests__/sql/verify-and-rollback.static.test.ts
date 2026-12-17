/**
 * The verify scripts are read-only, and the rollback notes read plainly.
 */
import {
  DROP_ROLLBACK,
  DROP_VERIFY,
  HISTORY_ROLLBACK,
  HISTORY_VERIFY,
  SCHEMA_ROLLBACK,
  SCHEMA_VERIFY,
  categoriesFromTypes,
  markdownProse,
  readRepoFile,
  statementsOf,
  withoutStrings,
} from './sql-test-helpers';

describe.each([SCHEMA_VERIFY, HISTORY_VERIFY, DROP_VERIFY])('%s', (file) => {
  const stmts = statementsOf(file);

  it('holds only queries', () => {
    expect(stmts.length).toBeGreaterThan(0);
    for (const s of stmts) expect(s).toMatch(/^(with|select) /);
  });

  it('never writes, locks or changes a setting', () => {
    const code = withoutStrings(stmts.join(';\n'));
    expect(code).not.toMatch(
      /\b(insert|update|delete|merge|truncate|drop|create|alter|grant|revoke|lock|copy|vacuum|call|do|begin|commit|set|reset|comment|select\s+cron\.(schedule|unschedule))\b/,
    );
    expect(code).not.toMatch(/\bfor (update|share|no key update|key share)\b/);
  });
});

describe('verify for the history migration', () => {
  const sql = statementsOf(HISTORY_VERIFY).join(';\n');

  it('names every category against its own old column', () => {
    const pairs = [...sql.matchAll(/\('(\w+)',fe\.(\w+)\)/g)].map((p) => `${p[1]}=${p[2]}`);
    expect(pairs).toEqual(categoriesFromTypes().map((c) => `${c}=${c}`));
  });

  it('ends with the per-profile, per-date comparison, differences first', () => {
    const last = statementsOf(HISTORY_VERIFY).slice(-1)[0];
    expect(last).toContain('as old_total_rupees');
    expect(last).toContain('as new_total_rupees');
    expect(last).toContain("then 'same' else 'DIFFERENT' end as status");
    expect(last).toMatch(/order by\(coalesce\(o\.old_total,0\) = coalesce\(n\.new_total,0\)\),p\.name,2$/);
  });
});

describe.each([SCHEMA_ROLLBACK, HISTORY_ROLLBACK, DROP_ROLLBACK])('%s', (file) => {
  const md = readRepoFile(file);

  it('reads plainly: no em dash, en dash, double hyphen or semicolon in the prose', () => {
    expect(markdownProse(md)).not.toMatch(/[\u2013\u2014;]|--/);
  });

  it('says it runs by hand, never as a migration', () => {
    expect(md).toContain('No tool runs it as a migration.');
  });
});
