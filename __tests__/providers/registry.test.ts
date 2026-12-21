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
  loginCategory,
  manualCategories,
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
      expect(p.categories.length).toBeGreaterThan(0);
      for (const c of p.categories) expect(categoryIds).toContain(c);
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

  it("offers kupraki's list in each category (decision wd-86f6155c)", () => {
    const ids = (c: string) => providersIn(c).map((p) => p.id);
    expect(ids('banks')).toEqual(expect.arrayContaining(['hdfc', 'icici', 'sbi', 'pnb', 'canara']));
    expect(ids('mutual_funds')).toEqual(expect.arrayContaining(['groww', 'zerodha', 'cams']));
    expect(ids('nps')).toEqual(expect.arrayContaining(['protean_cra', 'kfintech']));
    expect(ids('epf')).toEqual(['epfo']);
    // SBI's reader reads banks only: PPF is not on the YONO page it reads (pf-p3-sbi D7).
    expect(ids('ppf')).toEqual(expect.arrayContaining(['india_post']));
    expect(ids('ppf')).not.toContain('sbi');
    for (const c of ['stocks', 'gold']) expect(ids(c)).toEqual(expect.arrayContaining(['groww', 'zerodha']));
    for (const c of ['bonds', 'us_stocks']) expect(ids(c)).toContain('groww');
  });

  it('gives exact https origins only to ported providers, and none to planned ones', () => {
    const ported = PROVIDERS.filter((p) => p.reader === 'ported');
    expect(ported.map((p) => p.id)).toEqual(['hdfc', 'icici', 'sbi', 'pnb', 'canara', 'protean_cra', 'epfo', 'groww', 'zerodha', 'mf_central', 'tata_aia']);
    for (const p of ported) {
      expect(p.method).toBe('webview');
      for (const o of [...p.origins, ...p.maintenancePages]) expect(new URL(o).protocol).toBe('https:');
      for (const o of p.origins) expect(new URL(o).origin).toBe(o);
      expect(p.origins).toContain(new URL(p.loginUrl as string).origin);
    }
    for (const p of PROVIDERS.filter((x) => x.reader === 'planned')) {
      // Nothing can load for a provider whose reader is not built: the origin check fails closed.
      expect(p.origins).toEqual([]);
      expect(p.loginUrl).toBeNull();
      expect(p.maintenancePages).toEqual([]);
      expect(p.loginAttemptLimit).toBe(0);
      expect(p.yields.length).toBeGreaterThan(0);
    }
  });

  it('offers in the pickers only login categories that have a provider, and their providers in registry order', () => {
    expect(pickableCategories().map((c) => c.id)).toEqual(
      PROVIDER_CATEGORIES.filter((c) => c.entry === 'login' && PROVIDERS.some((p) => p.categories.includes(c.id))).map((c) => c.id),
    );
    expect(providersIn('banks').map((p) => p.id)).toEqual(PROVIDERS.filter((p) => p.categories.includes('banks')).map((p) => p.id));
  });

  it('keeps real estate, ESOPs and other hand-entered kinds out of the pickers', () => {
    const manual = manualCategories();
    expect(manual.map((c) => c.id)).toEqual(['property', 'other']);
    const covered = manual.flatMap((c) => c.covers);
    for (const k of ['real_estate', 'esops'] as const) expect(covered).toContain(k);
    expect(covered).not.toContain('endowment_plans');
    for (const c of manual) {
      expect(providersIn(c.id)).toEqual([]);
      expect(pickableCategories()).not.toContain(c);
    }
  });

  it('offers endowment plans under their own login category, for Tata AIA and Aditya Birla Sun Life only (pf-p3-endowment)', () => {
    const c = PROVIDER_CATEGORIES.find((x) => x.id === 'endowment');
    expect(c?.covers).toEqual(['endowment_plans']);
    expect(c?.entry).toBe('login');
    expect(pickableCategories().map((x) => x.id)).toContain('endowment');
    expect(providersIn('endowment').map((p) => p.id)).toEqual(['tata_aia', 'aditya_birla_sun_life']);
    for (const id of ['tata_aia', 'aditya_birla_sun_life']) {
      const p = PROVIDERS.find((x) => x.id === id);
      expect(p?.categories).toEqual(['endowment']);
      // Tata AIA's vault holds the login name and the date of birth (kupraki, pf-full-auto-all); ABSLI has no reader yet.
      expect(p?.secretFields.map((s) => s.field)).toEqual(id === 'tata_aia' ? ['username', 'date_of_birth'] : ['username']);
      // Tata AIA runs fully automatic (the app asks the OTP in the app); ABSLI is typed.
      expect(p?.maxLoginMode).toBe(id === 'tata_aia' ? 'auto' : 'user_types');
    }
    expect(SECRET_FIELDS).not.toContain('dob' as never);
    expect(SECRET_FIELDS).toContain('date_of_birth');
  });

  it('lists a login under its provider\'s first category, and an unknown provider under none', () => {
    expect(loginCategory('groww')).toBe('mutual_funds');
    expect(loginCategory('sbi')).toBe('banks');
    expect(loginCategory('not_a_provider')).toBeNull();
    expect(loginCategory(42)).toBeNull();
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

describe('the mode a new login starts at (kupraki: new logins start at filling)', () => {
  it('"Fill my login, I tap Login" wherever it is offered, typing otherwise', async () => {
    const { defaultLoginMode, offeredLoginModes, PROVIDERS, providerById } = await import('@/lib/providers/registry');
    expect(defaultLoginMode(providerById('hdfc')!)).toBe('autofill');
    expect(defaultLoginMode(providerById('pnb')!)).toBe('autofill');
    for (const p of PROVIDERS) {
      expect(defaultLoginMode(p)).toBe(offeredLoginModes(p).includes('autofill') ? 'autofill' : 'user_types');
    }
  });
});
