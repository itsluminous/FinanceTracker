/**
 * Endowment policies in the refresh sink (saveMyHoldings), on the dev preview's fake database:
 * a policy a later read no longer shows gets a 0 that day, a reader takes over the typed
 * endowment accounts of its insurer on its first read day, and a provider that does not cover
 * endowment plans cannot save one. Made-up policies (last 4 digits 00xx) and values only.
 */
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { saveMyHoldings, type HoldingsWrite } from '@/lib/db/refresh';
import type { HoldingRead } from '@/lib/refresh';
import { recordingDb } from './recording-db';

const LOGIN = '44444444-4444-4444-8444-44444444444c';

const P1: HoldingRead = { ref: 'pol-0042', kind: 'endowment_policy', label: 'Endowment policy', valuePaise: 98_760_00, units: 8, priceMicros: 12_345_00 * 10_000, maturityDate: '2034-03-15' };
const P2: HoldingRead = { ref: 'pol-0007', kind: 'endowment_policy', label: 'Endowment policy', valuePaise: 66_000_00, units: 11, priceMicros: 6_000_00 * 10_000 };

async function signIn() {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history: true }));
  const { data, error } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  return { fake, db: fake as unknown as Db, userId: (data as { user: { id: string } }).user.id };
}

const read = (recordDate: string, holdings: HoldingRead[], provider = 'tata_aia'): HoldingsWrite => ({
  loginId: LOGIN,
  loginMemberId: PREVIEW_IDS.ashaMember,
  provider,
  providerName: 'Tata AIA Life',
  recordDate,
  target: 'holdings',
  holdings,
});

function valuesOf(fake: FakeSupabase, ref: string): [string, number, string][] {
  const h = (fake.snapshot().holdings ?? []).find((x) => x.ref === ref);
  if (!h) return [];
  return (fake.snapshot().holding_values ?? [])
    .filter((v) => v.holding_id === h.id)
    .map((v) => [v.value_date, v.value_paise, v.source] as [string, number, string])
    .sort((x, y) => x[0].localeCompare(y[0]));
}

/** A typed Tata AIA endowment account, seeded as it would have been saved while the insurer had no reader. */
function seedTyped(fake: FakeSupabase, valuePaise: number, date: string): string {
  const id = '7a7a7a7a-0000-4000-8000-0000000000e1';
  const state = fake.snapshot();
  fake.reset({
    ...state,
    holdings: [...(state.holdings ?? []), { id, member_id: PREVIEW_IDS.ashaMember, category: 'endowment_plans', kind: 'typed', label: 'Typed', ref: 'tata_aia.t000000e1', provider_login_id: null, maturity_date: null, created_at: '2026-12-01T00:00:00.000Z' }],
    holding_values: [
      ...(state.holding_values ?? []),
      { id: '7b7b7b7b-0000-4000-8000-0000000000e1', holding_id: id, member_id: PREVIEW_IDS.ashaMember, value_date: date, value_paise: valuePaise, source: 'manual', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' },
    ],
  } as Parameters<FakeSupabase['reset']>[0]);
  return id;
}

describe('endowment policies in the refresh sink', () => {
  it('are saved in endowment_plans with their premiums counted and one instalment as the price', async () => {
    const { fake, db, userId } = await signIn();
    expect(await saveMyHoldings(db, userId, read('2026-12-10', [P1, P2]))).toBe(2);
    const h = (fake.snapshot().holdings ?? []).find((x) => x.ref === 'tata_aia.pol-0042');
    expect(h).toMatchObject({ category: 'endowment_plans', kind: 'endowment_policy', maturity_date: '2034-03-15' });
    const v = (fake.snapshot().holding_values ?? []).find((x) => x.holding_id === h?.id);
    expect(v).toMatchObject({ value_paise: 98_760_00, source: 'refresh' });
  });

  it('get a 0 on the day a later read no longer shows them, and keep every earlier day', async () => {
    const { fake, db, userId } = await signIn();
    await saveMyHoldings(db, userId, read('2026-12-10', [P1, P2]));
    await saveMyHoldings(db, userId, read('2026-12-11', [P1]));
    expect(valuesOf(fake, 'tata_aia.pol-0042').map((x) => x.slice(0, 2))).toEqual([['2026-12-10', 98_760_00], ['2026-12-11', 98_760_00]]);
    expect(valuesOf(fake, 'tata_aia.pol-0007').map((x) => x.slice(0, 2))).toEqual([['2026-12-10', 66_000_00], ['2026-12-11', 0]]);
  });

  it('take over the typed endowment account of the insurer on the first read day', async () => {
    const { fake, db, userId } = await signIn();
    const typed = seedTyped(fake, 50_000_00, '2026-12-02');
    await saveMyHoldings(db, userId, read('2026-12-10', [P1]));
    const of = (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id === typed).map((v) => [v.value_date, v.value_paise, v.source]);
    expect(of).toEqual([['2026-12-02', 50_000_00, 'manual'], ['2026-12-10', 0, 'refresh']]);
  });

  it('cannot be saved by a provider that does not cover endowment plans', async () => {
    const { fake, db, userId } = await signIn();
    const before = (fake.snapshot().holdings ?? []).length;
    await expect(saveMyHoldings(db, userId, read('2026-12-10', [P1], 'groww'))).rejects.toThrow();
    expect((fake.snapshot().holdings ?? []).length).toBe(before);
  });

  it('send the premiums counted as units and one instalment as the price to the values RPC', async () => {
    const ME = '11111111-1111-4111-8111-111111111111';
    const MEMBER = '22222222-2222-4222-8222-222222222222';
    const { db, rpcs } = recordingDb([
      { data: [{ id: MEMBER }], error: null },
      // This login's earlier positions: none.
      { data: [], error: null },
      { data: [{ id: 'h-1', category: 'endowment_plans', kind: 'endowment_policy', ref: 'tata_aia.pol-0042' }], error: null },
      // Typed accounts of the insurer: none.
      { data: [], error: null },
      { data: 1, error: null },
    ]);
    await saveMyHoldings(db, ME, { ...read('2026-12-10', [P1]), loginMemberId: MEMBER });
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0].args.p_values).toEqual([{ holding_id: 'h-1', value_paise: 98_760_00, units: 8, price_micros: 12_345_00 * 10_000 }]);
  });
});
