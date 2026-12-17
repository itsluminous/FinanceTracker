/**
 * SupabaseResultSink (pf-refresh): a target's holdings are saved for the signed-in person's own
 * member and nobody else's. Over the refresh fake, which applies the RPC's own-member rule as
 * is_own_member does. Every failure maps to a save code, and no database message, amount or ref
 * reaches the error.
 */
import { vi } from 'vitest';
import { SaveError, type HoldingsSave } from '@/lib/refresh';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';
import { SupabaseResultSink } from '../supabase-sink';
import { FAKE_MEMBER_ID, FAKE_USER_ID, fakeSupabase } from '../testing/fake-supabase';

blockNetwork();

const LOGIN = 'bbbbbbbb-0000-4000-8000-0000000000a1';
const OTHER_MEMBER = 'eeeeeeee-0000-4000-8000-0000000000ee';

const save = (over: Partial<HoldingsSave> = {}): HoldingsSave => ({
  runId: 'r1',
  recordDate: '2026-12-05',
  loginId: LOGIN,
  memberId: FAKE_MEMBER_ID,
  provider: 'hdfc',
  target: 'balances',
  holdings: [
    { ref: '1234', kind: 'savings', label: 'Savings', valuePaise: 12345678 },
    { ref: '5678', kind: 'current', label: 'Current', valuePaise: -250000 },
  ],
  ...over,
});

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'saved';
  } catch (e) {
    return e instanceof SaveError ? e.code : 'other';
  }
};

describe('SupabaseResultSink', () => {
  it('saves holdings and the day values for the caller own member, and tells the page', async () => {
    const sb = fakeSupabase();
    const onSaved = vi.fn();
    await new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID, onSaved }).saveHoldings(save());
    expect(sb.tables.holdings.map((h) => [h.member_id, h.provider_login_id, h.category, h.kind, h.ref, h.label])).toEqual([
      [FAKE_MEMBER_ID, LOGIN, 'bank_balance', 'savings', 'hdfc.1234', 'HDFC Bank savings 1234'],
      [FAKE_MEMBER_ID, LOGIN, 'bank_balance', 'current', 'hdfc.5678', 'HDFC Bank current 5678'],
    ]);
    expect(sb.tables.holding_values.map((v) => [v.value_paise, v.record_date, v.source])).toEqual([
      [12345678, '2026-12-05', 'refresh'],
      [-250000, '2026-12-05', 'refresh'],
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('a second save of the same day updates the same holdings, never a second row', async () => {
    const sb = fakeSupabase();
    const sink = new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID });
    await sink.saveHoldings(save());
    await sink.saveHoldings(save({ holdings: [{ ref: '1234', kind: 'savings', label: 'Savings', valuePaise: 1 }] }));
    expect(sb.tables.holdings).toHaveLength(2);
    expect(sb.tables.holding_values.map((v) => v.value_paise)).toEqual([1, -250000]);
  });

  it('refuses a login of another member before anything is written: save_not_own', async () => {
    const sb = fakeSupabase();
    const onSaved = vi.fn();
    const sink = new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID, onSaved });
    expect(await codeOf(sink.saveHoldings(save({ memberId: OTHER_MEMBER })))).toBe('save_not_own');
    expect(sb.writes).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('refuses when the signed-in person has no active member (removed from the family)', async () => {
    const sb = fakeSupabase();
    sb.tables.family_members[0].status = 'removed';
    expect(await codeOf(new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID }).saveHoldings(save()))).toBe('save_not_own');
    expect(sb.writes).toEqual([]);
  });

  it('a signed-in user who is not the login owner saves nothing, even for a member id they were handed', async () => {
    // Another user's session: their own member is not the login's.
    const sb = fakeSupabase(undefined, 'ffffffff-0000-4000-8000-0000000000ff');
    sb.tables.family_members.push({ id: OTHER_MEMBER, user_id: 'ffffffff-0000-4000-8000-0000000000ff', status: 'active', deleted_at: null });
    sb.tables.family_members.shift();
    const sink = new SupabaseResultSink({ client: sb.client, userId: 'ffffffff-0000-4000-8000-0000000000ff' });
    expect(await codeOf(sink.saveHoldings(save()))).toBe('save_not_own');
    expect(sb.writes).toEqual([]);
  });

  it('maps a refusal from the database to save_refused and anything else to save_failed, with no message kept', async () => {
    const lost = fakeSupabase();
    lost.failNext('holding_values');
    expect(await codeOf(new SupabaseResultSink({ client: lost.client, userId: FAKE_USER_ID }).saveHoldings(save()))).toBe('save_failed');

    const sb = fakeSupabase();
    // The RPC is the database's own check: a member that is not the caller's is refused there too.
    const rpc = sb.client.rpc.bind(sb.client);
    (sb.client as unknown as { rpc: unknown }).rpc = (name: string, args: Record<string, unknown>) => rpc(name as never, { ...args, p_member: OTHER_MEMBER } as never);
    const err = await new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID }).saveHoldings(save()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaveError);
    expect((err as SaveError).code).toBe('save_refused');
    expect(JSON.stringify(err) + String((err as Error).message)).not.toMatch(/12345678|1234|not your/);
  });

  it('an unknown provider is refused before any read', async () => {
    const sb = fakeSupabase();
    expect(await codeOf(new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID }).saveHoldings(save({ provider: 'nope' })))).toBe('save_refused');
    expect(sb.writes).toEqual([]);
  });

  it('a save that never answers fails as save_failed after the timeout', async () => {
    const sb = fakeSupabase();
    (sb.client as unknown as { rpc: unknown }).rpc = () => new Promise(() => undefined);
    vi.useFakeTimers();
    try {
      const p = codeOf(new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID, timeoutMs: 1000 }).saveHoldings(save()));
      await vi.advanceTimersByTimeAsync(1001);
      expect(await p).toBe('save_failed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('an empty read (no FDs) saves nothing and still counts as saved', async () => {
    const sb = fakeSupabase();
    await new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID }).saveHoldings(save({ target: 'deposits', holdings: [] }));
    expect(sb.tables.holdings).toEqual([]);
    expect(sb.writes).toEqual([]);
  });

  it('takes over the person own typed accounts of the provider in the saved category, in the same save', async () => {
    const sb = fakeSupabase();
    const TYPED = 'cccccccc-0000-4000-8000-0000000000c1';
    const OTHERS = 'cccccccc-0000-4000-8000-0000000000c2';
    const FD = 'cccccccc-0000-4000-8000-0000000000c3';
    sb.tables.holdings.push(
      { id: TYPED, member_id: FAKE_MEMBER_ID, category: 'bank_balance', kind: 'typed', ref: 'sbi.t0a1b2c3d', label: 'Savings' },
      { id: OTHERS, member_id: OTHER_MEMBER, category: 'bank_balance', kind: 'typed', ref: 'sbi.t0a1b2c3e', label: 'Savings' },
      { id: FD, member_id: FAKE_MEMBER_ID, category: 'fixed_deposits', kind: 'typed', ref: 'sbi.t0a1b2c3f', label: 'Deposit' },
    );
    await new SupabaseResultSink({ client: sb.client, userId: FAKE_USER_ID }).saveHoldings(save({ provider: 'sbi' }));
    const rpcs = sb.writes.filter((w) => w.op === 'rpc');
    expect(rpcs).toHaveLength(1);
    const values = (rpcs[0].payload as { p_values: { holding_id: string; value_paise: number }[] }).p_values;
    expect(values.filter((v) => v.holding_id === TYPED)).toEqual([expect.objectContaining({ value_paise: 0 })]);
    expect(values.some((v) => v.holding_id === OTHERS || v.holding_id === FD)).toBe(false);
  });
});

