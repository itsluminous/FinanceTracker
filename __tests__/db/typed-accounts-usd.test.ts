/**
 * US stocks typed in dollars, in the data layer, against the dev preview's fake database. The
 * rate comes from a stand-in, never the network. Made-up values only.
 */
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import {
  addMyTypedAccount,
  dueTypedAccounts,
  listMyTypedAccounts,
  monthsBefore,
  oldUsdRateDate,
  refreshMyUsdRates,
  saveMyTypedValues,
  type TypedAccount,
} from '@/lib/db/typed-accounts';
import type { Db } from '@/lib/db/types';
import type { UsdInrResult } from '@/lib/fx/frankfurter';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';

blockNetwork();

const TODAY = '2026-12-21';
const rateOf = (rateMicros: number, rateDate: string) => async (): Promise<UsdInrResult> => ({ kind: 'ok', rate: { rateMicros, rateDate, source: 'ecb' } });

async function signIn() {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed());
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  return { fake, db: fake as unknown as Db, userId: (data as { user: { id: string } }).user.id };
}

async function addUsd(db: Db, userId: string, cents = 1_520_00, rateMicros = 92_310_000, date = '2026-12-18') {
  const paise = Math.round((cents * rateMicros) / 1_000_000);
  const r = await addMyTypedAccount(
    db,
    userId,
    { provider: 'vested', category: 'us_stocks', name: 'Shares', valuePaise: paise, date, usd: { cents, rateMicros, rateDate: date } },
    'Earlier total',
    TODAY,
  );
  if (!r.ok) throw new Error(`add failed: ${r.error}`);
  return r.value;
}

async function mine(db: Db, userId: string): Promise<TypedAccount[]> {
  const r = await listMyTypedAccounts(db, userId);
  if (!r.ok) throw new Error('list failed');
  return r.value;
}

describe('US stocks in dollars', () => {
  it('saves the dollars, the rate and its date with the rupees, and reads them back', async () => {
    const { fake, db, userId } = await signIn();
    const added = await addUsd(db, userId);
    // $1,520.00 at ₹92.31 is ₹1,40,311.20.
    expect(added.lastPaise).toBe(1_40_311_20);
    const row = (fake.snapshot().holding_values ?? []).find((v) => v.holding_id === added.id);
    expect(row).toMatchObject({ value_paise: 1_40_311_20, usd_cents: 1_520_00, fx_rate_micros: 92_310_000, fx_rate_date: '2026-12-18', source: 'manual' });
    const a = (await mine(db, userId)).find((x) => x.id === added.id);
    expect(a?.lastUsd).toEqual({ cents: 1_520_00, rateMicros: 92_310_000, rateDate: '2026-12-18' });
    expect(a?.lastTypedDate).toBe('2026-12-18');
  });

  it('refuses dollars that do not match the rupees, a rate after the day, or a category other than US stocks', async () => {
    const { db, userId } = await signIn();
    const a = await addUsd(db, userId);
    const usd = { cents: 1_000_00, rateMicros: 92_000_000, rateDate: '2026-12-18' };
    expect(await saveMyTypedValues(db, userId, '2026-12-18', [{ holdingId: a.id, valuePaise: 92_000_01, usd }], TODAY)).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyTypedValues(db, userId, '2026-12-17', [{ holdingId: a.id, valuePaise: 92_000_00, usd }], TODAY)).toEqual({ ok: false, error: 'invalid' });
    const fd = await addMyTypedAccount(db, userId, { provider: 'bank_of_baroda', category: 'fixed_deposits', name: 'FD', valuePaise: 1_000_00, date: '2026-12-18' }, 'Earlier total', TODAY);
    if (!fd.ok) throw new Error('fd');
    expect(await saveMyTypedValues(db, userId, '2026-12-18', [{ holdingId: fd.value.id, valuePaise: 92_000_00, usd }], TODAY)).toEqual({ ok: false, error: 'invalid' });
    expect(
      await addMyTypedAccount(db, userId, { provider: 'bank_of_baroda', category: 'fixed_deposits', name: 'FD 2', valuePaise: 92_000_00, date: '2026-12-18', usd }, 'Earlier total', TODAY),
    ).toEqual({ ok: false, error: 'invalid' });
  });

  it('the fake database refuses a mismatch the way the real check does', async () => {
    const { db, userId } = await signIn();
    const a = await addUsd(db, userId);
    const member = (await import('@/lib/db/families')).getMyMembership;
    const m = await member(db, userId);
    if (!m.ok || !m.value) throw new Error('member');
    const { error } = await db.rpc('save_holding_values', {
      p_member: m.value.memberId,
      p_date: '2026-12-18',
      p_values: [{ holding_id: a.id, value_paise: 1, usd_cents: 1_520_00, fx_rate_micros: 92_310_000, fx_rate_date: '2026-12-18' }],
      p_source: 'manual',
    });
    expect(error?.message).toBe('The rupee amount does not match the dollars at that rate.');
    const item = { holding_id: a.id, value_paise: 1_40_311_20, usd_cents: 1_520_00, fx_rate_micros: 92_310_000, fx_rate_date: '2026-12-18' };
    const save = (usd_typed_on: string | number) =>
      db.rpc('save_holding_values', { p_member: m.value!.memberId, p_date: '2026-12-18', p_values: [{ ...item, usd_typed_on }], p_source: 'manual' });
    expect((await save('2026-02-30')).error?.code).toBe('22008');
    expect((await save('2026-12-19')).error?.message).toBe("The day the dollars were typed cannot be after the value's date.");
    expect((await save(18)).error?.message).toBe('The day the dollars were typed must be a date.');
  });

  it('a rate update saves the same dollars for today at the new rate, and does not count as typing them', async () => {
    const { fake, db, userId } = await signIn();
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    const result = await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), TODAY);
    expect(result).toEqual({ kind: 'updated', count: 1, rateMicros: 92_430_000, rateDate: '2026-12-18' });
    const rows = (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id === a.id).sort((x, y) => x.value_date.localeCompare(y.value_date));
    expect(rows.map((r) => [r.value_date, r.value_paise, r.usd_cents, r.fx_rate_micros, r.fx_rate_date, r.source])).toEqual([
      ['2026-12-11', 1_40_311_20, 1_520_00, 92_310_000, '2026-12-11', 'manual'],
      // $1,520.00 at ₹92.43 is ₹1,40,493.60. The older day keeps its own rate.
      [TODAY, 1_40_493_60, 1_520_00, 92_430_000, '2026-12-18', 'manual'],
    ]);
    const after = (await mine(db, userId)).find((x) => x.id === a.id) as TypedAccount;
    expect(after.lastDate).toBe(TODAY);
    expect(after.lastTypedDate).toBe('2026-12-11');
    expect(dueTypedAccounts([after], TODAY).map((x) => x.id)).toEqual([a.id]);
  });

  it('leaves an account that already has the day rate, and does nothing without dollar accounts', async () => {
    const { fake, db, userId } = await signIn();
    expect(await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), TODAY)).toEqual({ kind: 'none' });
    await addUsd(db, userId, 1_520_00, 92_430_000, '2026-12-18');
    const before = fake.snapshot().holding_values?.length;
    expect(await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), TODAY)).toEqual({ kind: 'upToDate', rate: { rateMicros: 92_430_000, rateDate: '2026-12-18' } });
    expect(fake.snapshot().holding_values?.length).toBe(before);
  });

  it('replaces a rate typed by hand for the ECB day, and keeps one typed for a later day', async () => {
    const { fake, db, userId } = await signIn();
    // Typed offline on Fri 18 Dec at ₹91.50. The ECB rate for 18 Dec is ₹92.43, so it replaces it.
    const a = await addUsd(db, userId, 1_000_00, 91_500_000, '2026-12-18');
    expect(await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), TODAY)).toEqual({ kind: 'updated', count: 1, rateMicros: 92_430_000, rateDate: '2026-12-18' });
    const today = (fake.snapshot().holding_values ?? []).find((v) => v.holding_id === a.id && v.value_date === TODAY);
    expect(today).toMatchObject({ value_paise: 92_430_00, fx_rate_micros: 92_430_000, fx_rate_date: '2026-12-18' });

    // A rate typed for Mon 21 Dec is newer than the 18 Dec ECB rate, so it stays, and the line says so.
    const { db: db2, userId: user2 } = await signIn();
    await addUsd(db2, user2, 1_000_00, 92_900_000, TODAY);
    expect(await refreshMyUsdRates(db2, user2, rateOf(92_430_000, '2026-12-18'), TODAY)).toEqual({ kind: 'upToDate', rate: { rateMicros: 92_900_000, rateDate: TODAY } });

    // With a second account on the ECB rate, the two use different rates, so no one rate is named.
    await addMyTypedAccount(
      db2,
      user2,
      { provider: 'vested', category: 'us_stocks', name: 'Other', valuePaise: 92_430_00, date: TODAY, usd: { cents: 1_000_00, rateMicros: 92_430_000, rateDate: '2026-12-18' } },
      'Earlier total',
      TODAY,
    );
    expect(await refreshMyUsdRates(db2, user2, rateOf(92_430_000, '2026-12-18'), TODAY)).toEqual({ kind: 'upToDate', rate: null });
  });

  it('a copy keeps the day the dollars were typed, and dollars typed for an earlier day reach the later copies', async () => {
    const { fake, db, userId } = await signIn();
    // 11 Dec: $1,520 typed. 18 Dec: a Refresh copies it at a new rate.
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), '2026-12-18');
    const rows = () =>
      (fake.snapshot().holding_values ?? [])
        .filter((v) => v.holding_id === a.id)
        .sort((x, y) => x.value_date.localeCompare(y.value_date))
        .map((r) => [r.value_date, r.usd_cents, r.value_paise, r.fx_rate_micros, r.usd_typed_on]);
    expect(rows()).toEqual([
      ['2026-12-11', 1_520_00, 1_40_311_20, 92_310_000, '2026-12-11'],
      ['2026-12-18', 1_520_00, 1_40_493_60, 92_430_000, '2026-12-11'],
    ]);
    // 21 Dec: the statement for 15 Dec says $1,700. The 18 Dec copy takes the new dollars at its own rate.
    const usd15 = { cents: 1_700_00, rateMicros: 92_200_000, rateDate: '2026-12-15' };
    expect((await saveMyTypedValues(db, userId, '2026-12-15', [{ holdingId: a.id, valuePaise: 1_56_740_00, usd: usd15 }], TODAY)).ok).toBe(true);
    expect(rows()).toEqual([
      ['2026-12-11', 1_520_00, 1_40_311_20, 92_310_000, '2026-12-11'],
      ['2026-12-15', 1_700_00, 1_56_740_00, 92_200_000, '2026-12-15'],
      // $1,700 at ₹92.43 is ₹1,57,131.
      ['2026-12-18', 1_700_00, 1_57_131_00, 92_430_000, '2026-12-15'],
    ]);
    const after = (await mine(db, userId)).find((x) => x.id === a.id) as TypedAccount;
    expect(after.lastUsd?.cents).toBe(1_700_00);
    expect(after.lastTypedDate).toBe('2026-12-15');
    // A Refresh now copies $1,700, not $1,520.
    await refreshMyUsdRates(db, userId, rateOf(92_500_000, '2026-12-21'), TODAY);
    expect(rows().at(-1)).toEqual([TODAY, 1_700_00, 1_57_250_00, 92_500_000, '2026-12-15']);
  });

  it('a corrected amount for the day already typed reaches its copies, and so does a second fix', async () => {
    const { fake, db, userId } = await signIn();
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), '2026-12-18');
    const copy = () => (fake.snapshot().holding_values ?? []).find((v) => v.holding_id === a.id && v.value_date === '2026-12-18');
    // Fix the 11 Dec amount: $1,600 at the 11 Dec rate.
    const fix = (cents: number) => ({ cents, rateMicros: 92_310_000, rateDate: '2026-12-11' });
    expect((await saveMyTypedValues(db, userId, '2026-12-11', [{ holdingId: a.id, valuePaise: 1_47_696_00, usd: fix(1_600_00) }], TODAY)).ok).toBe(true);
    // $1,600 at ₹92.43 is ₹1,47,888.
    expect(copy()).toMatchObject({ usd_cents: 1_600_00, value_paise: 1_47_888_00, usd_typed_on: '2026-12-11' });
    expect((await saveMyTypedValues(db, userId, '2026-12-11', [{ holdingId: a.id, valuePaise: 1_61_542_50, usd: fix(1_750_00) }], TODAY)).ok).toBe(true);
    expect(copy()).toMatchObject({ usd_cents: 1_750_00, value_paise: 1_61_752_50, usd_typed_on: '2026-12-11' });
  });

  it('a value typed for an earlier day leaves a later typed value and its copies alone', async () => {
    const { fake, db, userId } = await signIn();
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    const usd16 = { cents: 1_800_00, rateMicros: 92_000_000, rateDate: '2026-12-16' };
    expect((await saveMyTypedValues(db, userId, '2026-12-16', [{ holdingId: a.id, valuePaise: 1_65_600_00, usd: usd16 }], TODAY)).ok).toBe(true);
    await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), '2026-12-18');
    const usd14 = { cents: 1_600_00, rateMicros: 92_100_000, rateDate: '2026-12-14' };
    expect((await saveMyTypedValues(db, userId, '2026-12-14', [{ holdingId: a.id, valuePaise: 1_47_360_00, usd: usd14 }], TODAY)).ok).toBe(true);
    const by = (d: string) => (fake.snapshot().holding_values ?? []).find((v) => v.holding_id === a.id && v.value_date === d);
    expect(by('2026-12-16')).toMatchObject({ usd_cents: 1_800_00, usd_typed_on: '2026-12-16' });
    expect(by('2026-12-18')).toMatchObject({ usd_cents: 1_800_00, usd_typed_on: '2026-12-16' });
  });

  it('a value typed for an earlier day leaves another account and other members alone', async () => {
    const { fake, db, userId } = await signIn();
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    const b = await addMyTypedAccount(
      db,
      userId,
      { provider: 'vested', category: 'us_stocks', name: 'Other', valuePaise: 92_310_00, date: '2026-12-11', usd: { cents: 1_000_00, rateMicros: 92_310_000, rateDate: '2026-12-11' } },
      'Earlier total',
      TODAY,
    );
    if (!b.ok) throw new Error('b');
    await refreshMyUsdRates(db, userId, rateOf(92_430_000, '2026-12-18'), '2026-12-18');
    const before = JSON.stringify((fake.snapshot().holding_values ?? []).filter((v) => v.holding_id !== a.id));
    const usd15 = { cents: 1_700_00, rateMicros: 92_200_000, rateDate: '2026-12-15' };
    expect((await saveMyTypedValues(db, userId, '2026-12-15', [{ holdingId: a.id, valuePaise: 1_56_740_00, usd: usd15 }], TODAY)).ok).toBe(true);
    expect(JSON.stringify((fake.snapshot().holding_values ?? []).filter((v) => v.holding_id !== a.id))).toBe(before);
  });

  it('a value typed for an earlier day leaves a later rupee-only value of the same account alone', async () => {
    const { fake, db, userId } = await signIn();
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    expect((await saveMyTypedValues(db, userId, '2026-12-18', [{ holdingId: a.id, valuePaise: 1_50_000_00 }], TODAY)).ok).toBe(true);
    const usd15 = { cents: 1_700_00, rateMicros: 92_200_000, rateDate: '2026-12-15' };
    expect((await saveMyTypedValues(db, userId, '2026-12-15', [{ holdingId: a.id, valuePaise: 1_56_740_00, usd: usd15 }], TODAY)).ok).toBe(true);
    const row = (fake.snapshot().holding_values ?? []).find((v) => v.holding_id === a.id && v.value_date === '2026-12-18');
    expect(row).toMatchObject({ value_paise: 1_50_000_00, usd_cents: null, usd_typed_on: null });
  });

  it('typing the same dollars again counts as typing them', async () => {
    const { db, userId } = await signIn();
    const a = await addUsd(db, userId, 1_520_00, 92_310_000, '2026-12-11');
    const usd = { cents: 1_520_00, rateMicros: 92_430_000, rateDate: '2026-12-18' };
    expect((await saveMyTypedValues(db, userId, TODAY, [{ holdingId: a.id, valuePaise: 1_40_493_60, usd }], TODAY)).ok).toBe(true);
    const after = (await mine(db, userId)).find((x) => x.id === a.id) as TypedAccount;
    expect(after.lastTypedDate).toBe(TODAY);
    expect(dueTypedAccounts([after], TODAY)).toEqual([]);
  });

  it('saves nothing and says so when the rate cannot be fetched', async () => {
    const { fake, db, userId } = await signIn();
    await addUsd(db, userId);
    const before = JSON.stringify(fake.snapshot().holding_values);
    expect(await refreshMyUsdRates(db, userId, async () => ({ kind: 'failed', reason: 'network' }), TODAY)).toEqual({ kind: 'failed', offline: true });
    expect(await refreshMyUsdRates(db, userId, async () => ({ kind: 'none' }), TODAY)).toEqual({ kind: 'failed', offline: false });
    expect(JSON.stringify(fake.snapshot().holding_values)).toBe(before);
  });

  it('finds a rate three months old or more, the month kept to its last day', () => {
    expect(monthsBefore('2026-12-21', 3)).toBe('2026-09-21');
    expect(monthsBefore('2026-05-31', 3)).toBe('2026-02-28');
    const acct = (rateDate: string | null): TypedAccount => ({
      id: rateDate ?? 'x',
      provider: 'vested',
      category: 'us_stocks',
      name: 'n',
      lastPaise: 1,
      lastDate: '2026-12-01',
      lastUsd: rateDate ? { cents: 1, rateMicros: 1_000_000, rateDate } : null,
      lastTypedDate: '2026-12-01',
    });
    expect(oldUsdRateDate([acct('2026-09-22'), acct(null)], TODAY)).toBeNull();
    expect(oldUsdRateDate([acct('2026-09-21'), acct('2026-08-14'), acct('2026-12-18')], TODAY)).toBe('2026-08-14');
  });
});
