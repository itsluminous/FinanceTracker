/**
 * The provider registry is the only list of providers. These tests hold the
 * rest of the app to it: the SQL patterns on provider_logins.provider and
 * provider_login_secrets.field accept every id and field it names, every one
 * of the 20 value categories sits in exactly one registry category, and the
 * vault accepts exactly the registry's field names.
 */
import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '@/lib/categories';
import {
  PROVIDER_CATEGORIES,
  PROVIDERS,
  SECRET_FIELDS,
  isSecretField,
  pickableCategories,
  providersIn,
} from '@/lib/providers/registry';
import { assertFieldName } from '@/lib/vault/aad';
import { SCHEMA_MIGRATION, SETUP_FILE, statementsOf } from '../sql/sql-test-helpers';

function pattern(file: string, table: string, column: string): RegExp {
  const stmt = statementsOf(file).find((s) => s.startsWith(`create table public.${table}(`));
  expect(stmt, `${table} in ${file}`).toBeDefined();
  const m = new RegExp(`${column} text not null check\\(${column} ~ '([^']+)'\\)`).exec(stmt as string);
  expect(m, `${table}.${column} pattern in ${file}`).not.toBeNull();
  return new RegExp((m as RegExpExecArray)[1]);
}

describe('provider registry', () => {
  it.each([SCHEMA_MIGRATION, SETUP_FILE])('every provider id and field passes the SQL patterns in %s', (file) => {
    const provider = pattern(file, 'provider_logins', 'provider');
    const field = pattern(file, 'provider_login_secrets', 'field');
    for (const p of PROVIDERS) expect(p.id).toMatch(provider);
    for (const f of SECRET_FIELDS) expect(f).toMatch(field);
    for (const p of PROVIDERS) for (const s of p.secretFields) expect(s.field).toMatch(field);
  });

  it('has unique ids, and each provider names a known category and only registry fields', () => {
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    const categoryIds = PROVIDER_CATEGORIES.map((c) => c.id);
    expect(new Set(categoryIds).size).toBe(categoryIds.length);
    for (const p of PROVIDERS) {
      expect(categoryIds).toContain(p.category);
      expect(p.secretFields.length).toBeGreaterThan(0);
      for (const s of p.secretFields) expect(isSecretField(s.field)).toBe(true);
      expect(new Set(p.secretFields.map((s) => s.field)).size).toBe(p.secretFields.length);
    }
  });

  it('puts every one of the 20 value categories in exactly one registry category', () => {
    const covered = PROVIDER_CATEGORIES.flatMap((c) => c.covers);
    expect(covered).toHaveLength(20);
    expect([...covered].sort()).toEqual([...CATEGORIES].sort());
  });

  it('lists only HDFC and PNB, as webview providers with exact https origins', () => {
    expect(PROVIDERS.map((p) => p.id)).toEqual(['hdfc', 'pnb']);
    for (const p of PROVIDERS) {
      expect(p.method).toBe('webview');
      expect(p.category).toBe('banks');
      for (const o of [...p.origins, ...p.maintenancePages]) {
        const u = new URL(o);
        expect(u.protocol).toBe('https:');
      }
      for (const o of p.origins) expect(new URL(o).origin).toBe(o);
      expect(p.origins).toContain(new URL(p.loginUrl as string).origin);
    }
  });

  it('offers in the pickers only categories that have a provider, and their providers in registry order', () => {
    expect(pickableCategories().map((c) => c.id)).toEqual(
      PROVIDER_CATEGORIES.filter((c) => PROVIDERS.some((p) => p.category === c.id)).map((c) => c.id),
    );
    expect(providersIn('banks').map((p) => p.id)).toEqual(['hdfc', 'pnb']);
    expect(providersIn('nps')).toEqual([]);
  });

  it('is the vault field list: the AAD accepts exactly the registry fields', () => {
    for (const f of SECRET_FIELDS) expect(assertFieldName(f)).toBe(f);
    for (const f of ['pin', 'otp', 'Password', '']) expect(() => assertFieldName(f)).toThrow();
  });
});

describe('owner-only login rows (static SQL)', () => {
  const OWNER = /using\(\(select auth\.uid\(\)\) = user_id\) with check\(\(select auth\.uid\(\)\) = user_id\)$/;
  it.each([SCHEMA_MIGRATION, SETUP_FILE])('an admin cannot select another user\'s provider_logins, secrets or vault key in %s', (file) => {
    const stmts = statementsOf(file);
    for (const table of ['provider_logins', 'provider_login_secrets', 'vault_keys']) {
      expect(stmts).toContain(`alter table public.${table} enable row level security`);
      const policies = stmts.filter((s) => new RegExp(`^create policy "[^"]*" on public\\.${table} `).test(s));
      // One policy, for every command, whose only test is the caller's own id: no admin branch.
      expect(policies, table).toHaveLength(1);
      expect(policies[0]).toMatch(/ for all to authenticated /);
      expect(policies[0]).toMatch(OWNER);
      expect(policies[0]).not.toMatch(/admin|is_family|is_member/);
      // No view, and no function that bypasses RLS, reads them.
      for (const s of stmts.filter((x) => /^create (or replace )?view /.test(x) || / security definer /.test(x))) {
        expect(s).not.toMatch(new RegExp(`public\\.${table}\\b`));
      }
      expect(stmts.some((s) => new RegExp(`^grant [^;]*on (table )?public\\.${table}[^;]* to anon`).test(s))).toBe(false);
    }
  });
});
