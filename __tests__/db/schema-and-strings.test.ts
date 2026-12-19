import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '@/lib/categories';
import en from '@/locales/en/translation.json';
import { t } from '@/lib/i18n';

const ROOT = path.resolve(__dirname, '..', '..');
const sql = readFileSync(path.join(ROOT, 'supabase/DB_Setup.sql'), 'utf8');
const types = readFileSync(path.join(ROOT, 'lib/database.types.ts'), 'utf8');

function tableColumns(table: string): string[] {
  const match = new RegExp(`create table public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(sql);
  if (!match) throw new Error(`no table ${table}`);
  const created = match[1]
    .split('\n')
    .map((line) => /^\s{2}([a-z_]+)\s+(uuid|text|integer|bigint|date|timestamptz|bytea|numeric)/.exec(line)?.[1])
    .filter((name): name is string => Boolean(name));
  // Columns a later migration added, mirrored in DB_Setup.sql as alter table statements.
  const added = [...sql.matchAll(new RegExp(`alter table public\\.${table}\\n([\\s\\S]*?);`, 'g'))].flatMap((m) =>
    [...m[1].matchAll(/add column if not exists ([a-z_]+) /g)].map((c) => c[1]),
  );
  return [...created, ...added];
}

function rowColumns(table: string): string[] {
  const block = new RegExp(`\\n      ${table}: \\{\\n        Row: \\{([\\s\\S]*?)\\n        \\};`).exec(types);
  if (!block) throw new Error(`no type for ${table}`);
  return [...block[1].matchAll(/\n\s+([a-z_]+): /g)].map((m) => m[1]);
}

describe('database.types.ts matches DB_Setup.sql', () => {
  const tables = [...sql.matchAll(/create table public\.([a-z_]+) \(/g)].map((m) => m[1]);

  it('types every table', () => {
    expect(tables.length).toBe(10);
    for (const table of tables) expect(rowColumns(table).sort()).toEqual(tableColumns(table).sort());
  });

  it('types every RPC the app may call', () => {
    for (const fn of ['create_family', 'claim_placeholder', 'save_category_values', 'save_holding_values', 'family_daily_totals']) {
      expect(sql).toContain(`grant execute on function public.${fn}(`);
      expect(types).toContain(`      ${fn}: {`);
    }
  });

  it('uses the same 20 categories as the check constraint and the save RPC', () => {
    const constraint = /category text not null check \(category in \(([\s\S]*?)\)\)/.exec(sql)?.[1] ?? '';
    const listed = [...constraint.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...CATEGORIES].sort()).toEqual(listed.sort());
    expect(CATEGORIES).toHaveLength(20);
  });
});

describe('translation file', () => {
  const values = Object.entries(en as Record<string, string>);

  it('has no dash, double hyphen or semicolon in any string', () => {
    for (const [key, value] of values) {
      expect(value, key).not.toMatch(/[\u2013\u2014;]|--/);
    }
  });

  it('never doubles the period when a display name ends with one', () => {
    // A placeholder name such as "Kabir I." once rendered as "Kabir I.."
    expect(t('invitations.asName', { name: 'Kabir I.' })).toBe('Your name in this family: Kabir I.');
    expect(t('invitations.asName', { name: 'Kabir I.' })).not.toMatch(/\.\.$/);
  });

  it('fills placeholders and leaves unknown ones visible', () => {
    expect(t('invitations.accepted', { family: 'The Test family' })).toBe('You joined The Test family.');
    expect(t('invitations.accepted')).toBe('You joined {family}.');
  });

  it('is the only place screens take their words from', () => {
    for (const file of ['app/page.tsx', 'app/auth/login/page.tsx', 'app/invitations/page.tsx', 'app/family/new/page.tsx']) {
      const source = readFileSync(path.join(ROOT, file), 'utf8');
      // JSX text between tags that is not an expression.
      const literal = [...source.matchAll(/>[ \t]*\n?[ \t]*([A-Za-z][^<>{}()=;]*?)\s*</g)].map((m) => m[1]).filter((s) => /[a-z]{3}/.test(s));
      expect(literal, file).toEqual([]);
    }
  });
});
