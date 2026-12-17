/**
 * Demat positions in the refresh sink (saveMyHoldings): a security a later read of the same login no
 * longer shows was sold or matured, so it gets a 0 on that day. Runs on the dev preview's fake
 * database. Made-up ISINs (issuer code ZZ0x, as in lib/refresh/__tests__/demat.test.ts) and values.
 */
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { saveMyHoldings, type HoldingsWrite } from '@/lib/db/refresh';
import type { HoldingRead } from '@/lib/refresh';

const LOGIN = '44444444-4444-4444-8444-44444444444a';
const OTHER_LOGIN = '55555555-5555-4555-8555-55555555555b';

const A: HoldingRead = { ref: '0042-INEZZ0A01010', kind: 'demat_share', label: 'Share', valuePaise: 1_234_50, units: 10, priceMicros: 123_450_000 };
const B: HoldingRead = { ref: '0042-INEZZ0B01018', kind: 'demat_share', label: 'Share', valuePaise: 2_000_00, units: 20, priceMicros: 100_000_000 };
const BOND: HoldingRead = { ref: '0042-INEZZ0C07013', kind: 'demat_bond', label: 'Bond', valuePaise: 5_000_00, units: 5, priceMicros: 1_000_000_000, maturityDate: '2030-03-31' };

async function signIn() {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history: true }));
  const { data, error } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  return { fake, db: fake as unknown as Db, userId: (data as { user: { id: string } }).user.id };
}

const read = (recordDate: string, holdings: HoldingRead[], provider = 'cdsl', loginId = LOGIN): HoldingsWrite => ({
  loginId,
  loginMemberId: PREVIEW_IDS.ashaMember,
  provider,
  providerName: provider === 'cdsl' ? 'CDSL Easi' : 'NSDL IDeAS',
  recordDate,
  target: 'holdings',
  holdings,
});

function valuesOf(fake: FakeSupabase, provider: string, ref: string): [string, number][] {
  const h = (fake.snapshot().holdings ?? []).find((x) => x.ref === `${provider}.${ref}`);
  if (!h) return [];
  return (fake.snapshot().holding_values ?? [])
    .filter((v) => v.holding_id === h.id)
    .map((v) => [v.value_date, v.value_paise] as [string, number])
    .sort((x, y) => x[0].localeCompare(y[0]));
}

describe('demat positions a later read no longer shows', () => {
  it('get a 0 on that day and keep every earlier day', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [A, B, BOND]));
    await saveMyHoldings(db, userId, read('2026-12-11', [A]));
    expect(valuesOf(fake, 'cdsl', A.ref)).toEqual([['2026-12-10', 1_234_50], ['2026-12-11', 1_234_50]]);
    expect(valuesOf(fake, 'cdsl', B.ref)).toEqual([['2026-12-10', 2_000_00], ['2026-12-11', 0]]);
    expect(valuesOf(fake, 'cdsl', BOND.ref)).toEqual([['2026-12-10', 5_000_00], ['2026-12-11', 0]]);
  });

  it('get no second 0 on a later read that still does not show them', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [A, B]));
    await saveMyHoldings(db, userId, read('2026-12-11', [A]));
    await saveMyHoldings(db, userId, read('2026-12-12', [A]));
    expect(valuesOf(fake, 'cdsl', B.ref)).toEqual([['2026-12-10', 2_000_00], ['2026-12-11', 0]]);
  });

  it('are left as they were by an empty read', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [A, B]));
    await saveMyHoldings(db, userId, read('2026-12-11', []));
    expect(valuesOf(fake, 'cdsl', B.ref)).toEqual([['2026-12-10', 2_000_00]]);
  });

  it('are closed only for the same login and provider', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [A, B]));
    await saveMyHoldings(db, userId, read('2026-12-10', [A], 'nsdl', OTHER_LOGIN));
    await saveMyHoldings(db, userId, read('2026-12-11', [B], 'nsdl', OTHER_LOGIN));
    await saveMyHoldings(db, userId, read('2026-12-11', [B], 'cdsl', OTHER_LOGIN));
    // The CDSL login was not read again, so neither of its holdings changed.
    expect(valuesOf(fake, 'cdsl', A.ref)).toEqual([['2026-12-10', 1_234_50]]);
    expect(valuesOf(fake, 'cdsl', B.ref)).toEqual([['2026-12-10', 2_000_00], ['2026-12-11', 2_000_00]]);
    expect(valuesOf(fake, 'nsdl', A.ref)).toEqual([['2026-12-10', 1_234_50], ['2026-12-11', 0]]);
  });

  it('come back with their value when they show again', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [A, B]));
    await saveMyHoldings(db, userId, read('2026-12-11', [A]));
    await saveMyHoldings(db, userId, read('2026-12-12', [A, B]));
    expect(valuesOf(fake, 'cdsl', B.ref)).toEqual([['2026-12-10', 2_000_00], ['2026-12-11', 0], ['2026-12-12', 2_000_00]]);
  });
});

describe('closing many positions', () => {
  // Made-up ISINs with a valid check digit are not needed here: the sink checks only the ref's shape.
  const many = Array.from({ length: 130 }, (_, i): HoldingRead => ({ ...A, ref: `0042-INEZZ0${String(i).padStart(3, '0')}000` }));

  it('closes each of more than one request of them, once', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', many));
    await saveMyHoldings(db, userId, read('2026-12-11', [many[0]]));
    await saveMyHoldings(db, userId, read('2026-12-12', [many[0]]));
    const zeros = (fake.snapshot().holding_values ?? []).filter((v) => v.value_paise === 0);
    expect(zeros).toHaveLength(129);
    expect(new Set(zeros.map((v) => v.value_date))).toEqual(new Set(['2026-12-11']));
  });
});

describe('the order of saved days', () => {
  it('refuses a day before one already saved, so no open position is missed', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-12', [A, B]));
    await saveMyHoldings(db, userId, read('2026-12-13', [A]));
    const before = fake.snapshot().holding_values?.length ?? 0;
    // Another device with its clock a day behind.
    await expect(saveMyHoldings(db, userId, read('2026-12-12', [A]))).rejects.toThrow('later day');
    expect(fake.snapshot().holding_values?.length ?? 0).toBe(before);
  });

  it('refuses a day before one already saved even when it shows every earlier position', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-13', [A, B]));
    const before = fake.snapshot().holdings?.length ?? 0;
    await expect(saveMyHoldings(db, userId, read('2026-12-12', [A, B, BOND]))).rejects.toThrow('later day');
    // Nothing was written: not even the new bond's holding row.
    expect(fake.snapshot().holdings?.length ?? 0).toBe(before);
  });

  it('finds an open position in a later group of ids than the closed ones', async () => {
    const { fake, db, userId } = await signIn();
    const many = Array.from({ length: 110 }, (_, i): HoldingRead => ({ ...A, ref: `0042-INEZZ1${String(i).padStart(3, '0')}000` }));
    // 109 positions are closed on day 11; the 110th stays open until day 12, when it is sold too.
    await saveMyHoldings(db, userId, read('2026-12-10', [A, ...many]));
    await saveMyHoldings(db, userId, read('2026-12-11', [A, many[109]]));
    await saveMyHoldings(db, userId, read('2026-12-12', [A]));
    expect(valuesOf(fake, 'cdsl', many[109].ref)).toEqual([['2026-12-10', 1_234_50], ['2026-12-11', 1_234_50], ['2026-12-12', 0]]);
    expect(valuesOf(fake, 'cdsl', many[0].ref)).toEqual([['2026-12-10', 1_234_50], ['2026-12-11', 0]]);
  });
});

describe('the refresh sink and the registry', () => {
  it('keeps a bond maturity the page changes', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [BOND]));
    await saveMyHoldings(db, userId, read('2026-12-11', [{ ...BOND, maturityDate: '2031-03-31' }]));
    expect((fake.snapshot().holdings ?? []).find((h) => h.ref === `cdsl.${BOND.ref}`)?.maturity_date).toBe('2031-03-31');
  });

  it('refuses a holding outside the categories the provider is offered for, and saves nothing', async () => {
    const { fake, db, userId } = await signIn();
    const before = fake.snapshot().holding_values?.length ?? 0;
    await expect(saveMyHoldings(db, userId, read('2026-12-10', [A], 'protean_cra'))).rejects.toThrow('outside the provider categories');
    await expect(saveMyHoldings(db, userId, read('2026-12-10', [A], 'not_a_provider'))).rejects.toThrow('outside the provider categories');
    expect(fake.snapshot().holding_values?.length ?? 0).toBe(before);
  });
});
