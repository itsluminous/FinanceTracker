/**
 * Typed accounts against the dev preview's fake database, which keeps the
 * schema's owner rules for holdings and save_holding_values. Made-up values only.
 */
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import {
  addMyTypedAccount,
  daysBefore,
  dueTypedAccounts,
  listMyTypedAccounts,
  providerOfRef,
  removeMyTypedAccount,
  saveMyTypedValues,
  typedCategoriesFor,
  type TypedAccount,
} from '@/lib/db/typed-accounts';

const TODAY = '2026-12-20';

async function signIn(email = 'asha@example.com', history = false) {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history }));
  const { data, error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  return { fake, db: fake as unknown as Db, userId: (data as { user: { id: string } }).user.id };
}

const baroda = { provider: 'bank_of_baroda', category: 'bank_balance' as const, name: 'Savings', valuePaise: 45_000_00, date: '2026-12-02' };

describe('typed account helpers', () => {
  it('offers only the categories a provider with no reader covers', () => {
    expect(typedCategoriesFor('bank_of_baroda')).toEqual(['bank_balance', 'fixed_deposits']);
    expect(typedCategoriesFor('india_post')).toEqual(['ppf']);
    expect(typedCategoriesFor('sbi')).toEqual([]);
    expect(typedCategoriesFor('hdfc')).toEqual([]);
    // Groww is read for funds, stocks and gold: only bonds and US stocks are typed in.
    expect(typedCategoriesFor('groww')).toEqual(['bonds', 'us_stocks']);
    expect(typedCategoriesFor('nobody')).toEqual([]);
  });

  it('reads the provider back from a typed ref and nothing else', () => {
    expect(providerOfRef('bank_of_baroda.t0a1b2c3d')).toBe('bank_of_baroda');
    expect(providerOfRef('earlier.bank_balance')).toBe('earlier');
    expect(providerOfRef('hdfc.1234')).toBeNull();
    expect(providerOfRef('madeup.t0a1b2c3d')).toBeNull();
    expect(providerOfRef(null)).toBeNull();
  });

  it('asks for accounts with no value or a value a week old or more', () => {
    const a = (id: string, lastDate: string | null): TypedAccount => ({ id, provider: 'bank_of_baroda', category: 'bank_balance', name: id, lastPaise: 1, lastDate, lastUsd: null, lastTypedDate: lastDate });
    expect(daysBefore(TODAY, 7)).toBe('2026-12-13');
    expect(dueTypedAccounts([a('new', null), a('old', '2026-12-13'), a('fresh', '2026-12-14')], TODAY).map((x) => x.id)).toEqual(['new', 'old']);
  });
});

describe('typed accounts in the database', () => {
  it('adds an account with its first value, as a manual holding of the caller only', async () => {
    const { fake, db, userId } = await signIn();
    const added = await addMyTypedAccount(db, userId, { ...baroda, category: 'fixed_deposits' }, 'Earlier total', TODAY);
    expect(added.ok).toBe(true);
    const state = fake.snapshot();
    const holding = state.holdings?.find((h) => h.kind === 'typed') as unknown as Record<string, unknown>;
    expect(holding).toMatchObject({ member_id: PREVIEW_IDS.ashaMember, category: 'fixed_deposits', label: 'Savings', provider_login_id: null });
    expect(String(holding.ref)).toMatch(/^bank_of_baroda\.t[0-9a-f]{8}$/);
    expect(state.holding_values?.filter((v) => v.holding_id === holding.id)).toEqual([
      expect.objectContaining({ value_date: '2026-12-02', value_paise: 45_000_00, source: 'manual', member_id: PREVIEW_IDS.ashaMember }),
    ]);
    const list = await listMyTypedAccounts(db, userId);
    expect(list).toEqual({ ok: true, value: [expect.objectContaining({ provider: 'bank_of_baroda', name: 'Savings', lastPaise: 45_000_00, lastDate: '2026-12-02' })] });
  });

  it('keeps a category value typed earlier as an Earlier total, so Home does not drop it', async () => {
    const { fake, db, userId } = await signIn();
    const before = fake.snapshot().category_values.filter((v) => v.member_id === PREVIEW_IDS.ashaMember && v.category === 'bank_balance');
    expect(before.length).toBeGreaterThan(0);
    const latest = [...before].sort((x, y) => (x.value_date < y.value_date ? 1 : -1))[0];
    expect(latest.value_paise).toBeGreaterThan(0);
    expect((await addMyTypedAccount(db, userId, baroda, 'Earlier total', TODAY)).ok).toBe(true);
    const list = await listMyTypedAccounts(db, userId);
    if (!list.ok) throw new Error('list failed');
    expect(list.value.map((a) => [a.provider, a.name, a.lastPaise])).toEqual(
      expect.arrayContaining([['bank_of_baroda', 'Savings', 45_000_00], ['earlier', 'Earlier total', latest.value_paise]]),
    );
    // A second account in the same category makes no second Earlier total.
    expect((await addMyTypedAccount(db, userId, { ...baroda, provider: 'axis', name: 'Salary' }, 'Earlier total', TODAY)).ok).toBe(true);
    const again = await listMyTypedAccounts(db, userId);
    expect(again.ok && again.value.filter((a) => a.provider === 'earlier')).toHaveLength(1);
  });

  it('refuses a read provider, a category the provider does not hold, a future date and bad names before any write', async () => {
    const { fake, db, userId } = await signIn();
    const before = JSON.stringify(fake.snapshot().holdings ?? []);
    for (const bad of [
      { ...baroda, provider: 'hdfc' },
      { ...baroda, category: 'ppf' as const },
      { ...baroda, date: '2026-12-21' },
      { ...baroda, name: '   ' },
      { ...baroda, name: 'x'.repeat(61) },
      { ...baroda, valuePaise: -1 },
      { ...baroda, valuePaise: 1.5 },
    ]) {
      expect(await addMyTypedAccount(db, userId, bad, 'Earlier total', TODAY)).toEqual({ ok: false, error: 'invalid' });
    }
    expect(JSON.stringify(fake.snapshot().holdings ?? [])).toBe(before);
  });

  it('saves new values only for the caller own typed accounts', async () => {
    const { fake, db, userId } = await signIn('asha@example.com', true);
    const added = await addMyTypedAccount(db, userId, { ...baroda, category: 'fixed_deposits' }, 'Earlier total', TODAY);
    if (!added.ok) throw new Error('add failed');
    expect(await saveMyTypedValues(db, userId, TODAY, [{ holdingId: added.value.id, valuePaise: 47_500_00 }], TODAY)).toEqual({ ok: true, value: 1 });
    const list = await listMyTypedAccounts(db, userId);
    expect(list.ok && list.value[0]).toMatchObject({ lastPaise: 47_500_00, lastDate: TODAY });
    // A read account, or someone else's, is refused.
    const other = fake.snapshot().holdings?.find((h) => h.kind !== 'typed' && h.member_id === PREVIEW_IDS.ashaMember);
    expect(other).toBeDefined();
    expect(await saveMyTypedValues(db, userId, TODAY, [{ holdingId: (other as { id: string }).id, valuePaise: 1 }], TODAY)).toEqual({ ok: false, error: 'not_allowed' });
    expect(await saveMyTypedValues(db, userId, '2026-12-21', [{ holdingId: added.value.id, valuePaise: 1 }], TODAY)).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyTypedValues(db, userId, TODAY, [{ holdingId: 'not-an-id', valuePaise: 1 }], TODAY)).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyTypedValues(db, userId, TODAY, [], TODAY)).toEqual({ ok: false, error: 'invalid' });
  });

  it('another person cannot see, save or remove the account', async () => {
    const asha = await signIn();
    const added = await addMyTypedAccount(asha.db, asha.userId, { ...baroda, category: 'fixed_deposits' }, 'Earlier total', TODAY);
    if (!added.ok) throw new Error('add failed');
    // Ravi is in the same family. He can read the family's values, but not save or remove Asha's account.
    const { data } = await asha.fake.auth.signInWithPassword({ email: 'ravi@example.com', password: PREVIEW_PASSWORD });
    const ravi = (data as { user: { id: string } }).user.id;
    const list = await listMyTypedAccounts(asha.db, ravi);
    expect(list.ok && list.value.find((a) => a.id === added.value.id)).toBeFalsy();
    expect(await saveMyTypedValues(asha.db, ravi, TODAY, [{ holdingId: added.value.id, valuePaise: 1 }], TODAY)).toEqual({ ok: false, error: 'not_allowed' });
    expect(await removeMyTypedAccount(asha.db, ravi, added.value.id)).toEqual({ ok: false, error: 'not_found' });
    expect(asha.fake.snapshot().holdings?.some((h) => h.id === added.value.id)).toBe(true);
  });

  it('removes the account and its values', async () => {
    const { fake, db, userId } = await signIn();
    const added = await addMyTypedAccount(db, userId, { ...baroda, category: 'fixed_deposits' }, 'Earlier total', TODAY);
    if (!added.ok) throw new Error('add failed');
    expect(await removeMyTypedAccount(db, userId, added.value.id)).toEqual({ ok: true, value: true });
    expect(fake.snapshot().holdings?.some((h) => h.id === added.value.id)).toBe(false);
    expect(fake.snapshot().holding_values?.some((v) => v.holding_id === added.value.id)).toBe(false);
    expect(await removeMyTypedAccount(db, userId, added.value.id)).toEqual({ ok: false, error: 'not_found' });
  });

  it('takes the account back out when its first value cannot be saved', async () => {
    const { fake, db, userId } = await signIn();
    fake.configure({ failRpc: ['save_holding_values'] });
    expect((await addMyTypedAccount(db, userId, { ...baroda, category: 'fixed_deposits' }, 'Earlier total', TODAY)).ok).toBe(false);
    expect(fake.snapshot().holdings?.some((h) => h.kind === 'typed')).toBe(false);
  });

  it('fails closed with no network', async () => {
    const { fake, db, userId } = await signIn();
    fake.reset({ ...fake.snapshot(), offline: true });
    expect((await listMyTypedAccounts(db, userId)).ok).toBe(false);
    expect((await addMyTypedAccount(db, userId, baroda, 'Earlier total', TODAY)).ok).toBe(false);
  });
});
