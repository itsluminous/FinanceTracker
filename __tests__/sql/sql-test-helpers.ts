/**
 * Helpers for static checks on the SQL files (tests only).
 *
 * No Postgres server runs where these tests run, so the SQL is checked as
 * text: a file is split into top-level statements (respecting quotes,
 * dollar-quoted bodies and comments), comments are removed, and each
 * statement is lowercased outside string literals with whitespace collapsed,
 * so patterns stay simple and literal values keep their case. Ported from
 * BankrollTracker's src/lib/db/sql-test-helpers.ts.
 */
import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

export const REPO_ROOT = join(__dirname, '..', '..');

export const SCHEMA_MIGRATION = 'supabase/migrations/20261213000000_families_schema.sql';
export const HISTORY_MIGRATION = 'supabase/migrations/20261213010000_migrate_history.sql';
export const SETUP_FILE = 'supabase/DB_Setup.sql';
export const SCHEMA_VERIFY = 'supabase/verify_20261213_families_schema.sql';
export const HISTORY_VERIFY = 'supabase/verify_20261213_migrate_history.sql';
export const SCHEMA_ROLLBACK = 'supabase/ROLLBACK_20261213_families_schema.md';
export const HISTORY_ROLLBACK = 'supabase/ROLLBACK_20261213_migrate_history.md';
export const CARRY_MIGRATION = 'supabase/migrations/20261220000000_carry_values_forward.sql';
export const CARRY_VERIFY = 'supabase/verify_20261220_carry_values_forward.sql';
export const CARRY_ROLLBACK = 'supabase/ROLLBACK_20261220_carry_values_forward.md';
export const DROP_MIGRATION = 'supabase/migrations/20261221000000_drop_old_tables.sql';
export const DROP_VERIFY = 'supabase/verify_20261221_drop_old_tables.sql';
export const DROP_ROLLBACK = 'supabase/ROLLBACK_20261221_drop_old_tables.md';
export const USD_MIGRATION = 'supabase/migrations/20261222000000_us_stocks_dollars.sql';
export const USD_VERIFY = 'supabase/verify_20261222_us_stocks_dollars.sql';
export const USD_ROLLBACK = 'supabase/ROLLBACK_20261222_us_stocks_dollars.md';
export const TYPED_ON_MIGRATION = 'supabase/migrations/20261223000000_us_stocks_typed_on.sql';
export const TYPED_ON_VERIFY = 'supabase/verify_20261223_us_stocks_typed_on.sql';
export const TYPED_ON_ROLLBACK = 'supabase/ROLLBACK_20261223_us_stocks_typed_on.md';

export function repoFileExists(rel: string): boolean {
  return existsSync(resolve(REPO_ROOT, rel));
}

export function readRepoFile(rel: string): string {
  return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
}

/**
 * Split SQL into top-level statements with comments removed. Semicolons
 * inside single-quoted strings, double-quoted identifiers and dollar-quoted
 * bodies ($$ ... $$, $tag$ ... $tag$) do not end a statement.
 */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? sql.length : nl;
      cur += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      cur += ' ';
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      cur += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        const body = sql.slice(i + tag.length, end === -1 ? sql.length : end);
        cur += tag + stripCommentsOnly(body) + (end === -1 ? '' : tag);
        i = stop;
        continue;
      }
    }
    if (ch === ';') {
      if (cur.trim()) out.push(normalize(cur));
      cur = '';
      i++;
      continue;
    }
    cur += ch;
    i++;
  }
  if (cur.trim()) out.push(normalize(cur));
  return out;
}

/** Remove -- and block comments from a function body, keeping strings. */
function stripCommentsOnly(body: string): string {
  let res = '';
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    const next = body[i + 1];
    if (ch === '-' && next === '-') {
      const nl = body.indexOf('\n', i);
      i = nl === -1 ? body.length : nl;
      res += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = body.indexOf('*/', i + 2);
      i = end === -1 ? body.length : end + 2;
      res += ' ';
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < body.length) {
        if (body[j] === "'") {
          if (body[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      res += body.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    res += ch;
    i++;
  }
  return res;
}

/** Lowercase everything except single-quoted string literals. */
function lowerOutsideStrings(sql: string): string {
  return sql
    .split(/('(?:[^']|'')*')/)
    .map((part, i) => (i % 2 === 1 ? part : part.toLowerCase()))
    .join('');
}

/**
 * Lowercase (outside string literals) and collapse whitespace. Spaces before
 * and inside "(", before ")" and around "," are removed. A space after ")" is
 * kept.
 */
export function normalize(stmt: string): string {
  return lowerOutsideStrings(stmt)
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ',')
    .trim();
}

/** Replace single-quoted string literals with '' so keyword checks ignore text. */
export function withoutStrings(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, "''");
}

export function statementsOf(rel: string): string[] {
  return splitStatements(readRepoFile(rel));
}

/** Index of the first statement matching re, or -1. */
export function firstIndex(stmts: string[], re: RegExp): number {
  return stmts.findIndex((s) => re.test(s));
}

/** The create statement of public.<name>(...) function, or ''. */
export function functionStmt(stmts: string[], name: string): string {
  return stmts.find((s) => s.startsWith(`create or replace function public.${name}(`)) ?? '';
}

/** The $$ body of a function or DO statement, or ''. */
export function bodyOf(stmt: string): string {
  return (/\$\$(.*)\$\$/.exec(stmt) ?? ['', ''])[1];
}

/** Every message passed to RAISE EXCEPTION in the SQL text, as written. */
export function raiseMessages(sql: string): string[] {
  return [...sql.matchAll(/raise exception\s+'((?:[^']|'')*)'/gi)].map((m) => m[1].replace(/''/g, "'"));
}

/**
 * The asset categories, read from lib/categories.ts
 * (HIGH_MEDIUM_RISK_CATEGORIES then LOW_RISK_CATEGORIES, in order). They are
 * the old lib/types.ts interfaces, in the same order.
 */
export function categoriesFromTypes(): string[] {
  const src = readRepoFile('lib/categories.ts');
  const keys = (name: string): string[] => {
    const m = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(src);
    if (!m) throw new Error(`list ${name} not found in lib/categories.ts`);
    return [...m[1].matchAll(/'(\w+)'/g)].map((k) => k[1]);
  };
  return [...keys('HIGH_MEDIUM_RISK_CATEGORIES'), ...keys('LOW_RISK_CATEGORIES')];
}

/** Quoted names in a normalized `x in('a','b',...)` list that follows `prefix`. */
export function inList(stmt: string, prefix: string): string[] {
  const at = stmt.indexOf(prefix);
  if (at === -1) return [];
  const rest = stmt.slice(at + prefix.length);
  const close = rest.indexOf(')');
  return [...rest.slice(0, close).matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

/**
 * Prose of a markdown file: fenced code blocks, inline code and table
 * separator rows (|---|---|) removed.
 */
export function markdownProse(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/^\|[-| :]+\|$/gm, ' ');
}

/** The arguments after the message of every RAISE EXCEPTION, as written. */
export function raiseArguments(sql: string): string[] {
  return [...sql.matchAll(/raise exception\s+'(?:[^']|'')*'\s*,\s*([^;]*?)\s*(?:using\b[^;]*)?;/gi)].map((m) => m[1].trim());
}
