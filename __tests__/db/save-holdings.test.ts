/**
 * The refresh sink saves only to the caller's own member (pf-refresh). saveMyHoldings looks the
 * member up from the signed-in user, refuses a login that reads for anyone else before any write,
 * and sends that looked-up id, never one from the caller, to save_holding_values.
 */
import { describe, expect, it } from 'vitest';
import { NotOwnMemberError, saveMyHoldings, type HoldingsWrite } from '@/lib/db/refresh';
import { recordingDb } from './recording-db';

const ME = '11111111-1111-4111-8111-111111111111';
const MY_MEMBER = '22222222-2222-4222-8222-222222222222';
const OTHER_MEMBER = '33333333-3333-4333-8333-333333333333';
const LOGIN = '44444444-4444-4444-8444-444444444444';

const write = (over: Partial<HoldingsWrite> = {}): HoldingsWrite => ({
  loginId: LOGIN,
  loginMemberId: MY_MEMBER,
  provider: 'hdfc',
  providerName: 'HDFC Bank',
  recordDate: '2026-12-05',
  target: 'balances',
  holdings: [
    { ref: 'sb-1', kind: 'savings', label: 'Savings', valuePaise: 12345678 },
    { ref: 'od-1', kind: 'current', label: 'Overdraft', valuePaise: -250000 },
  ],
  ...over,
});

const own = (id = MY_MEMBER) => ({ data: [{ id }], error: null });

describe('saveMyHoldings', () => {
  it('writes holdings and values for the caller own member only', async () => {
    const { db, queries, rpcs } = recordingDb([
      own(),
      { data: [{ id: 'h-1', category: 'bank_balance', kind: 'savings', ref: 'hdfc.sb-1' }, { id: 'h-2', category: 'bank_balance', kind: 'current', ref: 'hdfc.od-1' }], error: null },
      { data: [], error: null },
      { data: 2, error: null },
    ]);
    expect(await saveMyHoldings(db, ME, write())).toBe(2);
    expect(queries[0]).toMatchObject({ table: 'family_members', op: 'select' });
    expect(queries[0].filters).toEqual(expect.arrayContaining([['eq', 'user_id', ME], ['eq', 'status', 'active'], ['is', 'deleted_at', null]]));
    expect(queries[1]).toMatchObject({ table: 'holdings', op: 'upsert', options: { onConflict: 'member_id,category,kind,ref' } });
    const rows = queries[1].payload as { member_id: string; ref: string }[];
    expect(rows.map((r) => r.member_id)).toEqual([MY_MEMBER, MY_MEMBER]);
    expect(rows.map((r) => r.ref)).toEqual(['hdfc.sb-1', 'hdfc.od-1']);
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0].name).toBe('save_holding_values');
    expect(rpcs[0].args).toMatchObject({ p_member: MY_MEMBER, p_date: '2026-12-05', p_source: 'refresh' });
    expect(rpcs[0].args.p_values).toEqual([
      { holding_id: 'h-1', value_paise: 12345678, units: null, price_micros: null },
      { holding_id: 'h-2', value_paise: -250000, units: null, price_micros: null },
    ]);
  });

  it('refuses a login that reads for another member, before any write', async () => {
    const { db, queries, rpcs } = recordingDb([own()]);
    await expect(saveMyHoldings(db, ME, write({ loginMemberId: OTHER_MEMBER }))).rejects.toBeInstanceOf(NotOwnMemberError);
    expect(queries.map((q) => q.op)).toEqual(['select']);
    expect(rpcs).toEqual([]);
  });

  it('refuses when the caller has no single active member, never guessing one', async () => {
    for (const reply of [{ data: [], error: null }, { data: [{ id: MY_MEMBER }, { id: OTHER_MEMBER }], error: null }]) {
      const { db, queries, rpcs } = recordingDb([reply]);
      await expect(saveMyHoldings(db, ME, write())).rejects.toBeInstanceOf(NotOwnMemberError);
      expect(queries).toHaveLength(1);
      expect(rpcs).toEqual([]);
    }
  });

  it('a row RLS returned for someone else does not change the member written', async () => {
    // The member read filters on the caller's user id; even if the reply named another member,
    // the write still has to match the login's member, so a mismatch stops it.
    const { db, rpcs } = recordingDb([own(OTHER_MEMBER)]);
    await expect(saveMyHoldings(db, ME, write())).rejects.toBeInstanceOf(NotOwnMemberError);
    expect(rpcs).toEqual([]);
  });

  it('refuses a holding ref too long for the schema, before the values RPC', async () => {
    const { db, rpcs } = recordingDb([own()]);
    await expect(saveMyHoldings(db, ME, write({ holdings: [{ ref: 'x'.repeat(40), kind: 'savings', label: 'Savings', valuePaise: 1 }] }))).rejects.toThrow('holding ref too long');
    expect(rpcs).toEqual([]);
  });

  it('refuses a Groww holding in a category Groww leaves to be typed in (bonds), before the values RPC', async () => {
    const { db, rpcs } = recordingDb([own()]);
    const groww = write({ provider: 'groww', providerName: 'Groww', target: 'holdings', holdings: [{ ref: 's-00000000000001', kind: 'demat_bond', label: 'Bond', valuePaise: 100 }] });
    await expect(saveMyHoldings(db, ME, groww)).rejects.toThrow('holding outside the provider categories');
    expect(rpcs).toEqual([]);
  });

  it('saves nothing for an empty read, after the member check', async () => {
    const { db, queries, rpcs } = recordingDb([own()]);
    expect(await saveMyHoldings(db, ME, write({ holdings: [] }))).toBe(0);
    expect(queries).toHaveLength(1);
    expect(rpcs).toEqual([]);
  });

  describe('taking over typed accounts', () => {
    const T1 = '55555555-5555-4555-8555-555555555555';
    const T2 = '66666666-6666-4666-8666-666666666666';
    const T3 = '77777777-7777-4777-8777-777777777777';
    const sbi = (over: Partial<HoldingsWrite> = {}) =>
      write({ provider: 'sbi', providerName: 'State Bank of India', holdings: [{ ref: '4321', kind: 'savings', label: 'Savings', valuePaise: 500000 }], ...over });
    const upserted = { data: [{ id: 'h-1', category: 'bank_balance', kind: 'savings', ref: 'sbi.4321' }], error: null };

    it('saves a 0 for each typed account of the provider in the saved category, in the same save', async () => {
      const { db, queries, rpcs } = recordingDb([
        own(),
        upserted,
        // Typed rows in bank_balance: one SBI, one ICICI, one Earlier total. Only SBI's is taken over.
        { data: [{ id: T1, category: 'bank_balance', ref: 'sbi.t0a1b2c3d' }, { id: T2, category: 'bank_balance', ref: 'icici.t0a1b2c3d' }, { id: T3, category: 'bank_balance', ref: 'earlier.bank_balance' }], error: null },
        { data: [], error: null },
        { data: 2, error: null },
      ]);
      await saveMyHoldings(db, ME, sbi());
      expect(queries[2]).toMatchObject({ table: 'holdings', op: 'select' });
      expect(queries[2].filters).toEqual(expect.arrayContaining([['eq', 'member_id', MY_MEMBER], ['eq', 'kind', 'typed'], ['in', 'category', ['bank_balance']]]));
      expect(queries[3]).toMatchObject({ table: 'holding_values', op: 'select' });
      expect(queries[3].filters).toEqual(expect.arrayContaining([['eq', 'member_id', MY_MEMBER], ['in', 'holding_id', [T1]], ['eq', 'source', 'refresh']]));
      expect(rpcs).toHaveLength(1);
      expect(rpcs[0].args).toMatchObject({ p_member: MY_MEMBER, p_source: 'refresh' });
      expect(rpcs[0].args.p_values).toEqual([
        { holding_id: 'h-1', value_paise: 500000, units: null, price_micros: null },
        { holding_id: T1, value_paise: 0, units: null, price_micros: null },
      ]);
    });

    it('leaves a typed account that was taken over before alone', async () => {
      const { db, rpcs } = recordingDb([
        own(),
        upserted,
        { data: [{ id: T1, category: 'bank_balance', ref: 'sbi.t0a1b2c3d' }], error: null },
        { data: [{ holding_id: T1 }], error: null },
        { data: 1, error: null },
      ]);
      await saveMyHoldings(db, ME, sbi());
      expect(rpcs[0].args.p_values).toEqual([{ holding_id: 'h-1', value_paise: 500000, units: null, price_micros: null }]);
    });

    it('a typed account in a category the read did not save is not asked for', async () => {
      const { db, queries } = recordingDb([own(), upserted, { data: [], error: null }, { data: 1, error: null }]);
      await saveMyHoldings(db, ME, sbi());
      expect(queries[2].filters).toEqual(expect.arrayContaining([['in', 'category', ['bank_balance']]]));
    });

    it('a failed typed lookup fails the whole save, before the values RPC', async () => {
      const { db, rpcs } = recordingDb([own(), upserted, { data: null, error: { code: '57014' } }]);
      await expect(saveMyHoldings(db, ME, sbi())).rejects.toMatchObject({ code: '57014' });
      expect(rpcs).toEqual([]);
    });
  });
});
