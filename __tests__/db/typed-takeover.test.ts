/**
 * A reader takes over the typed accounts of its provider (pf-phase3 D5, pf-p3-sbi): the first read
 * that saves a category saves a 0 for each typed account of that provider in it, in the same
 * save. Earlier days keep the typed value, the read value counts from that day, and the typed
 * account is no longer listed, asked for or saved to. Runs on the dev preview's fake database,
 * which keeps the schema's owner rules. Made-up values only.
 */
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { saveMyHoldings } from '@/lib/db/refresh';
import { addMyTypedAccount, listMyTypedAccounts, saveMyTypedValues } from '@/lib/db/typed-accounts';
import { carryForward } from '@/lib/dev-preview/carry-forward';

const TODAY = '2026-12-20';
const LOGIN = '44444444-4444-4444-8444-444444444444';

async function signIn() {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history: true }));
  const { data, error } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  return { fake, db: fake as unknown as Db, userId: (data as { user: { id: string } }).user.id };
}

/**
 * A typed SBI account kupraki made while SBI had no reader (typed accounts cannot be added for a
 * provider that is read, so it is seeded as it would have been saved then).
 */
let seq = 0;
function seedTypedSbi(fake: FakeSupabase, category: 'bank_balance' | 'fixed_deposits' | 'ppf' | 'nps' | 'direct_equity' | 'bonds' | 'equity_mutual_funds' | 'debt_mutual_funds' | 'gold_etfs_funds', valuePaise: number, date: string, provider = 'sbi'): string {
  seq += 1;
  const n = String(seq).padStart(4, '0');
  const holdingId = `7a7a7a7a-0000-4000-8000-00000000${n}`;
  const state = fake.snapshot();
  fake.reset({
    ...state,
    holdings: [...(state.holdings ?? []), { id: holdingId, member_id: PREVIEW_IDS.ashaMember, category, kind: 'typed', label: 'Typed', ref: `${provider}.t0000${n}`, provider_login_id: null, maturity_date: null, created_at: '2026-12-01T00:00:00.000Z' }],
    holding_values: [
      ...(state.holding_values ?? []),
      { id: `7b7b7b7b-0000-4000-8000-00000000${n}`, holding_id: holdingId, member_id: PREVIEW_IDS.ashaMember, value_date: date, value_paise: valuePaise, source: 'manual', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' },
    ],
  } as Parameters<FakeSupabase['reset']>[0]);
  return holdingId;
}

function sbiRead(recordDate: string, valuePaise = 7_25_000_00) {
  return {
    loginId: LOGIN,
    loginMemberId: PREVIEW_IDS.ashaMember,
    provider: 'sbi',
    providerName: 'State Bank of India',
    recordDate,
    target: 'balances' as const,
    holdings: [{ ref: '4321', kind: 'savings' as const, label: 'Savings', valuePaise }],
  };
}

describe('a reader taking over typed accounts', () => {
  it('stops the typed value on the read day and keeps every day before it', async () => {
    const { fake, db, userId } = await signIn();
    const savings = { value: { id: seedTypedSbi(fake, 'bank_balance', 5_00_000_00, '2026-12-02') } };
    const fd = { value: { id: seedTypedSbi(fake, 'fixed_deposits', 2_00_000_00, '2026-12-02') } };

    await saveMyHoldings(db, userId, sbiRead('2026-12-10'));

    const values = fake.snapshot().holding_values ?? [];
    const of = (id: string) => values.filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise, v.source]);
    // The typed savings keeps its first value and gets a 0 on the read day. The typed deposit is
    // in a category the read did not save, so it is left alone.
    expect(of(savings.value.id)).toEqual([['2026-12-02', 5_00_000_00, 'manual'], ['2026-12-10', 0, 'refresh']]);
    expect(of(fd.value.id)).toEqual([['2026-12-02', 2_00_000_00, 'manual']]);

    const list = await listMyTypedAccounts(db, userId);
    if (!list.ok) throw new Error('list failed');
    expect(list.value.map((a) => a.id)).not.toContain(savings.value.id);
    expect(list.value.map((a) => a.id)).toContain(fd.value.id);
    // Home's carry-forward: the typed value counts up to the day before the read, the read value
    // from the read day on, and the two never add up.
    const state = fake.snapshot();
    const cat = new Map((state.holdings ?? []).map((h) => [h.id, h.category]));
    const rows = carryForward(
      state.category_values.filter((c) => c.member_id === PREVIEW_IDS.ashaMember),
      values.filter((v) => v.member_id === PREVIEW_IDS.ashaMember).map((v) => ({ ...v, category: cat.get(v.holding_id) as string })),
    );
    const bank = (date: string) => rows.find((r) => r.value_date === date && r.category === 'bank_balance')?.value_paise;
    const typedDayBank = bank('2026-12-02') as number;
    expect(typedDayBank).toBeGreaterThanOrEqual(5_00_000_00);
    expect(bank('2026-12-10')).toBe(typedDayBank - 5_00_000_00 + 7_25_000_00);
    // The taken-over account cannot be saved to any more.
    expect(await saveMyTypedValues(db, userId, TODAY, [{ holdingId: savings.value.id, valuePaise: 1 }], TODAY)).toEqual({ ok: false, error: 'not_allowed' });
  });

  it('takes an account over once: a second read writes no second 0', async () => {
    const { fake, db, userId } = await signIn();
    const savings = { value: { id: seedTypedSbi(fake, 'bank_balance', 5_00_000_00, '2026-12-02') } };
    await saveMyHoldings(db, userId, sbiRead('2026-12-10'));
    await saveMyHoldings(db, userId, sbiRead('2026-12-12', 7_30_000_00));
    const rows = (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id === savings.value.id);
    expect(rows.map((v) => v.value_date)).toEqual(['2026-12-02', '2026-12-10']);
  });

  it('never touches another provider, the Earlier total or another member', async () => {
    const { fake, db, userId } = await signIn();
    const baroda = await addMyTypedAccount(db, userId, { provider: 'bank_of_baroda', category: 'bank_balance', name: 'Salary', valuePaise: 1_00_000_00, date: '2026-12-02' }, 'Earlier total', TODAY);
    if (!baroda.ok) throw new Error('add failed');
    const before = JSON.stringify((fake.snapshot().holding_values ?? []).filter((v) => v.holding_id !== undefined && v.source !== 'refresh'));
    await saveMyHoldings(db, userId, sbiRead('2026-12-10'));
    const after = fake.snapshot().holding_values ?? [];
    expect(JSON.stringify(after.filter((v) => v.source !== 'refresh'))).toBe(before);
    // The only refresh values are the read account's own.
    const holdings = fake.snapshot().holdings ?? [];
    const refreshIds = new Set(after.filter((v) => v.source === 'refresh' && v.value_date === '2026-12-10').map((v) => v.holding_id));
    for (const id of refreshIds) {
      const h = holdings.find((x) => x.id === id);
      expect(h?.member_id).toBe(PREVIEW_IDS.ashaMember);
      expect(h?.kind === 'typed' ? String(h.ref).startsWith('sbi.t') : true).toBe(true);
    }
  });
});

describe('the ICICI reader taking over typed ICICI accounts', () => {
  const iciciRead = (target: 'balances' | 'deposits', recordDate: string) => ({
    loginId: LOGIN,
    loginMemberId: PREVIEW_IDS.ashaMember,
    provider: 'icici',
    providerName: 'ICICI Bank',
    recordDate,
    target,
    holdings:
      target === 'balances'
        ? [{ ref: '4321', kind: 'savings' as const, label: 'Savings', valuePaise: 3_10_000_00 }]
        : [{ ref: 'fd-1111', kind: 'fixed_deposit' as const, label: 'Fixed deposit', valuePaise: 1_00_000_00, maturityDate: '2027-03-31' }],
  });

  it('stops each typed ICICI account on the day of the first read of its category and keeps its history', async () => {
    const { fake, db, userId } = await signIn();
    const savings = seedTypedSbi(fake, 'bank_balance', 3_00_000_00, '2026-12-02', 'icici');
    const fd = seedTypedSbi(fake, 'fixed_deposits', 1_00_000_00, '2026-12-02', 'icici');
    const other = seedTypedSbi(fake, 'bank_balance', 9_00_00, '2026-12-02', 'bank_of_baroda');

    await saveMyHoldings(db, userId, iciciRead('balances', '2026-12-15'));
    await saveMyHoldings(db, userId, iciciRead('deposits', '2026-12-15'));

    const values = fake.snapshot().holding_values ?? [];
    const of = (id: string) => values.filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise, v.source]);
    expect(of(savings)).toEqual([['2026-12-02', 3_00_000_00, 'manual'], ['2026-12-15', 0, 'refresh']]);
    expect(of(fd)).toEqual([['2026-12-02', 1_00_000_00, 'manual'], ['2026-12-15', 0, 'refresh']]);
    // Another provider's typed account is left as it was.
    expect(of(other)).toEqual([['2026-12-02', 9_00_00, 'manual']]);
    const list = await listMyTypedAccounts(db, userId);
    if (!list.ok) throw new Error('list failed');
    expect(list.value.map((a) => a.id)).not.toContain(savings);
    expect(list.value.map((a) => a.id)).not.toContain(fd);
    expect(list.value.map((a) => a.id)).toContain(other);
  });

  it('a new typed ICICI account is refused now that ICICI is read', async () => {
    const { db, userId } = await signIn();
    const added = await addMyTypedAccount(db, userId, { provider: 'icici', category: 'bank_balance', name: 'Salary', valuePaise: 1_00, date: '2026-12-02' }, 'Earlier total', TODAY);
    expect(added.ok).toBe(false);
  });
});

describe('the Canara reader taking over typed Canara accounts', () => {
  const canaraRead = (target: 'balances' | 'deposits', recordDate: string) => ({
    loginId: LOGIN,
    loginMemberId: PREVIEW_IDS.ashaMember,
    provider: 'canara',
    providerName: 'Canara Bank',
    recordDate,
    target,
    holdings:
      target === 'balances'
        ? [{ ref: '4321', kind: 'savings' as const, label: 'Savings', valuePaise: 2_10_500_25 }]
        : [{ ref: 'fd-1111', kind: 'fixed_deposit' as const, label: 'Fixed deposit', valuePaise: 1_00_000_00, maturityDate: '2027-03-31' }],
  });

  it('stops each typed Canara account on the day of the first read of its category and keeps its history', async () => {
    const { fake, db, userId } = await signIn();
    const savings = seedTypedSbi(fake, 'bank_balance', 2_00_000_00, '2026-12-02', 'canara');
    const fd = seedTypedSbi(fake, 'fixed_deposits', 1_00_000_00, '2026-12-02', 'canara');
    const other = seedTypedSbi(fake, 'bank_balance', 9_00_00, '2026-12-02', 'bank_of_baroda');

    await saveMyHoldings(db, userId, canaraRead('balances', '2026-12-16'));
    await saveMyHoldings(db, userId, canaraRead('deposits', '2026-12-16'));

    const values = fake.snapshot().holding_values ?? [];
    const of = (id: string) => values.filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise, v.source]);
    expect(of(savings)).toEqual([['2026-12-02', 2_00_000_00, 'manual'], ['2026-12-16', 0, 'refresh']]);
    expect(of(fd)).toEqual([['2026-12-02', 1_00_000_00, 'manual'], ['2026-12-16', 0, 'refresh']]);
    // Another provider's typed account is left as it was.
    expect(of(other)).toEqual([['2026-12-02', 9_00_00, 'manual']]);
    const list = await listMyTypedAccounts(db, userId);
    if (!list.ok) throw new Error('list failed');
    expect(list.value.map((a) => a.id)).not.toContain(savings);
    expect(list.value.map((a) => a.id)).not.toContain(fd);
    expect(list.value.map((a) => a.id)).toContain(other);
  });

  it('a read that finds no deposit leaves a typed Canara deposit typed', async () => {
    const { fake, db, userId } = await signIn();
    const fd = seedTypedSbi(fake, 'fixed_deposits', 1_00_000_00, '2026-12-02', 'canara');
    await saveMyHoldings(db, userId, { ...canaraRead('deposits', '2026-12-16'), holdings: [] });
    const values = (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id === fd);
    expect(values.map((v) => v.source)).toEqual(['manual']);
  });

  it('a new typed Canara account is refused now that Canara is read', async () => {
    const { db, userId } = await signIn();
    const added = await addMyTypedAccount(db, userId, { provider: 'canara', category: 'bank_balance', name: 'Salary', valuePaise: 1_00, date: '2026-12-02' }, 'Earlier total', TODAY);
    expect(added.ok).toBe(false);
  });
});

describe('the NPS reader taking over typed NPS accounts', () => {
  const npsRead = (recordDate: string) => ({
    loginId: LOGIN,
    loginMemberId: PREVIEW_IDS.ashaMember,
    provider: 'protean_cra',
    providerName: 'Protean CRA (NSDL)',
    recordDate,
    target: 'holdings' as const,
    // Made-up: 10 units at 20.5 in Tier I scheme E.
    holdings: [{ ref: 't1-sbi-e', kind: 'nps_scheme' as const, label: 'NPS scheme', valuePaise: 205_00, units: 10, priceMicros: 20_500_000 }],
  });

  it('stops a typed Protean account on the read day, keeps its history, and leaves other record keepers typed', async () => {
    const { fake, db, userId } = await signIn();
    const protean = seedTypedSbi(fake, 'nps', 3_00_000_00, '2026-12-02', 'protean_cra');
    const kfin = seedTypedSbi(fake, 'nps', 1_00_000_00, '2026-12-02', 'kfintech');
    const rpc = vi.spyOn(fake, 'rpc');

    await saveMyHoldings(db, userId, npsRead('2026-12-10'));

    const values = fake.snapshot().holding_values ?? [];
    const of = (id: string) => values.filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise, v.source]);
    expect(of(protean)).toEqual([['2026-12-02', 3_00_000_00, 'manual'], ['2026-12-10', 0, 'refresh']]);
    expect(of(kfin)).toEqual([['2026-12-02', 1_00_000_00, 'manual']]);
    // The scheme's units and NAV go with its value in the same save.
    const sent = rpc.mock.calls.find((c) => c[0] === 'save_holding_values')?.[1] as { p_values: { units: number | null; price_micros: number | null; value_paise: number }[] };
    expect(sent.p_values).toEqual(expect.arrayContaining([expect.objectContaining({ value_paise: 205_00, units: 10, price_micros: 20_500_000 })]));
    const read = (fake.snapshot().holdings ?? []).find((h) => h.kind === 'nps_scheme');
    expect(read?.category).toBe('nps');

    const list = await listMyTypedAccounts(db, userId);
    if (!list.ok) throw new Error('list failed');
    expect(list.value.map((a) => a.id)).not.toContain(protean);
    expect(list.value.map((a) => a.id)).toContain(kfin);
  });
});

describe('a depository reader taking over typed demat accounts', () => {
  // Made-up ISINs (issuer code ZZ0x, as in lib/refresh/__tests__/demat.test.ts).
  const share = { ref: '0042-INEZZ0A01010', kind: 'demat_share' as const, label: 'Share', valuePaise: 1_234_50, units: 10, priceMicros: 123_450_000 };
  const bond = { ref: '0042-INEZZ0C07013', kind: 'demat_bond' as const, label: 'Bond', valuePaise: 5_000_00, units: 5, priceMicros: 1_000_000_000, maturityDate: '2030-03-31' };
  const cdslRead = (recordDate: string, holdings: (typeof share | typeof bond)[]) => ({
    loginId: LOGIN,
    loginMemberId: PREVIEW_IDS.ashaMember,
    provider: 'cdsl',
    providerName: 'CDSL Easi',
    recordDate,
    target: 'holdings' as const,
    holdings,
  });

  it('stops typed CDSL stocks and bonds on the read day, keeps their history, and leaves NSDL typed', async () => {
    const { fake, db, userId } = await signIn();
    const stocks = seedTypedSbi(fake, 'direct_equity', 2_00_000_00, '2026-12-02', 'cdsl');
    const bonds = seedTypedSbi(fake, 'bonds', 50_000_00, '2026-12-02', 'cdsl');
    const nsdl = seedTypedSbi(fake, 'direct_equity', 1_00_000_00, '2026-12-02', 'nsdl');

    await saveMyHoldings(db, userId, cdslRead('2026-12-10', [share, bond]));

    const values = fake.snapshot().holding_values ?? [];
    const of = (id: string) => values.filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise, v.source]);
    expect(of(stocks)).toEqual([['2026-12-02', 2_00_000_00, 'manual'], ['2026-12-10', 0, 'refresh']]);
    expect(of(bonds)).toEqual([['2026-12-02', 50_000_00, 'manual'], ['2026-12-10', 0, 'refresh']]);
    expect(of(nsdl)).toEqual([['2026-12-02', 1_00_000_00, 'manual']]);
    const held = fake.snapshot().holdings ?? [];
    expect(held.find((h) => h.kind === 'demat_share')).toMatchObject({ category: 'direct_equity', ref: 'cdsl.0042-INEZZ0A01010', maturity_date: null });
    expect(held.find((h) => h.kind === 'demat_bond')).toMatchObject({ category: 'bonds', ref: 'cdsl.0042-INEZZ0C07013', maturity_date: '2030-03-31' });
  });

  it('a read with shares only leaves a typed CDSL bonds account typed', async () => {
    const { fake, db, userId } = await signIn();
    const bonds = seedTypedSbi(fake, 'bonds', 50_000_00, '2026-12-02', 'cdsl');
    await saveMyHoldings(db, userId, cdslRead('2026-12-10', [share]));
    const values = (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id === bonds);
    expect(values.map((v) => v.source)).toEqual(['manual']);
  });
});

describe('the Zerodha reader taking over typed Zerodha accounts', () => {
  // Made-up ISINs (issuer code ZZ, as in lib/refresh/__tests__/zerodha-skeleton.test.ts).
  const share = { ref: '0042-INEZZ0A01010', kind: 'demat_share' as const, label: 'Share', valuePaise: 1_234_50, units: 10, priceMicros: 123_450_000 };
  const goldEtf = { ref: '0042-INFZZ0A01019', kind: 'gold_etf' as const, label: 'Gold ETF', valuePaise: 6_012_00, units: 100, priceMicros: 60_120_000 };
  const fund = { ref: '0042-INFZZ0B01017', kind: 'fund_equity' as const, label: 'Equity fund', valuePaise: 563_91, units: 12.345, priceMicros: 45_678_900 };
  type Row = typeof share | typeof goldEtf | typeof fund;
  const zerodhaRead = (recordDate: string, holdings: Row[]) => ({
    loginId: LOGIN,
    loginMemberId: PREVIEW_IDS.ashaMember,
    provider: 'zerodha',
    providerName: 'Zerodha',
    recordDate,
    target: 'holdings' as const,
    holdings,
  });

  it('stops typed Zerodha stocks, equity funds and gold on the read day, keeps their history, and leaves debt funds typed', async () => {
    const { fake, db, userId } = await signIn();
    const stocks = seedTypedSbi(fake, 'direct_equity', 2_00_000_00, '2026-12-02', 'zerodha');
    const funds = seedTypedSbi(fake, 'equity_mutual_funds', 1_00_000_00, '2026-12-02', 'zerodha');
    const gold = seedTypedSbi(fake, 'gold_etfs_funds', 50_000_00, '2026-12-02', 'zerodha');
    const debt = seedTypedSbi(fake, 'debt_mutual_funds', 30_000_00, '2026-12-02', 'zerodha');

    await saveMyHoldings(db, userId, zerodhaRead('2026-12-10', [share, goldEtf, fund]));

    const values = fake.snapshot().holding_values ?? [];
    const of = (id: string) => values.filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise, v.source]);
    for (const [id, typed] of [[stocks, 2_00_000_00], [funds, 1_00_000_00], [gold, 50_000_00]] as const) {
      expect(of(id)).toEqual([['2026-12-02', typed, 'manual'], ['2026-12-10', 0, 'refresh']]);
    }
    expect(of(debt)).toEqual([['2026-12-02', 30_000_00, 'manual']]);
    const held = fake.snapshot().holdings ?? [];
    expect(held.find((h) => h.kind === 'gold_etf')).toMatchObject({ category: 'gold_etfs_funds', ref: 'zerodha.0042-INFZZ0A01019' });
    expect(held.find((h) => h.kind === 'fund_equity')).toMatchObject({ category: 'equity_mutual_funds', ref: 'zerodha.0042-INFZZ0B01017' });
  });

  it('closes a fund a later read no longer shows, once, and keeps the rest', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, zerodhaRead('2026-12-10', [share, goldEtf, fund]));
    await saveMyHoldings(db, userId, zerodhaRead('2026-12-11', [share, goldEtf]));
    await saveMyHoldings(db, userId, zerodhaRead('2026-12-12', [share, goldEtf]));
    const held = fake.snapshot().holdings ?? [];
    const id = held.find((h) => h.kind === 'fund_equity')?.id;
    const values = (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id === id).map((v) => [v.value_date, v.value_paise]);
    expect(values).toEqual([['2026-12-10', 563_91], ['2026-12-11', 0]]);
  });
});
