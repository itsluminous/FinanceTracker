/**
 * Test-only: the production refresh dependencies (productionRefreshDeps, so the Supabase run
 * store, the Supabase sink and the app's shared policy store) with the real PNB adapter over the
 * engine's fake host on the SYNTHETIC PNB pages. Logins come from an in-memory Supabase stand-in
 * seeded with one PNB login for the caller's own member. Nothing contacts PNB or Supabase. Uses
 * fs-backed fixtures, so it is for tests only.
 */
import { FakeClock, MemoryResultSink, type LoginTarget, type ResultSink, type SecretResolver } from '@/lib/refresh';
import { pnbAdapter } from '@/lib/refresh/adapters/pnb';
import type { FakeHost } from '@/lib/refresh/testing/fake-host';
import { pnbHost, type PnbScenario } from '@/lib/refresh/testing/pnb-scenario';
import type { RefreshDeps } from '../deps';
import { productionRefreshDeps } from '../production-deps';
import type { PolicyStore } from '../local-policy-store';
import { FAKE_MEMBER_ID, FAKE_USER_ID, fakeSupabase, type FakeSupabase } from './fake-supabase';
import { TestBankPage } from './test-deps';

export const PNB_LOGIN_ID = 'bbbbbbbb-0000-4000-8000-0000000000a1';

export interface PnbProductionDeps extends RefreshDeps {
  clock: FakeClock;
  /** The sink the run saved to: a MemoryResultSink unless `realSink` asked for the Supabase one. */
  sink: ResultSink;
  memorySink: MemoryResultSink | null;
  sb: FakeSupabase;
  hosts: FakeHost[];
}

export function pnbProductionDeps(
  o: {
    scenario?: PnbScenario;
    loginMode?: LoginTarget['loginMode'];
    clock?: FakeClock;
    /** Defaults to the app's shared store (appPolicyStore), as in production. */
    policies?: PolicyStore;
    /** Save through the production Supabase sink into the fake's holdings, not a memory sink. */
    realSink?: boolean;
    /** The login reads for this member instead of the caller's own. */
    loginMemberId?: string;
  } = {},
): PnbProductionDeps {
  const clock = o.clock ?? new FakeClock(Date.now());
  const sb = fakeSupabase(() => clock.now());
  sb.tables.provider_logins.push({
    id: PNB_LOGIN_ID,
    user_id: FAKE_USER_ID,
    member_id: o.loginMemberId ?? FAKE_MEMBER_ID,
    provider: 'pnb',
    label: 'PNB - Example',
    login_mode: o.loginMode ?? 'auto',
    login_mode_cap: null,
    login_cap_reason: null,
    login_cap_set_at: null,
    login_cap_blocked_until: null,
    sort_order: 0,
    created_at: '2026-12-01T00:00:00.000Z',
  });
  const hosts: FakeHost[] = [];
  const memorySink = o.realSink ? null : new MemoryResultSink();
  // The fake host resolves its own synthetic credentials; the vault only has to be unlocked.
  const vault: SecretResolver = { resolve: async () => 'unused: the fake host has its own secrets' };
  const deps = productionRefreshDeps({
    client: sb.client,
    userId: FAKE_USER_ID,
    ...(memorySink ? { sink: memorySink } : {}),
    getUnlockedVault: async () => vault,
    policies: o.policies,
    platform: {
      device: 'Test device',
      adapters: [pnbAdapter],
      createHost: () => {
        const h = pnbHost(clock, o.scenario, [PNB_LOGIN_ID]);
        hosts.push(h);
        return h;
      },
      BankPage: TestBankPage,
    },
  });
  return { ...deps, clock, memorySink, sb, hosts, refreshLogs: null };
}
