/**
 * listRefreshLogins reads a login_mode the database never holds (its check allows three values)
 * as typing, the safest mode, and keeps the three it does hold. Rows are put straight into the
 * dev preview's fake, which refuses such values on insert and update. Made-up data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { listRefreshLogins } from '@/lib/db/refresh';
import type { Db } from '@/lib/db/types';

let fake: FakeSupabase;
let userId: string;
let memberId: string;

beforeEach(async () => {
  fake = new FakeSupabase(memoryStorage(), previewSeed);
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  userId = (data as { user: { id: string } }).user.id;
  memberId = fake.snapshot().family_members.find((m) => m.user_id === userId && m.status === 'active')!.id as string;
});

describe('listRefreshLogins login_mode (R2-S5)', () => {
  it('null or an unknown value reads as user_types; the three real modes read as saved', async () => {
    const state = fake.snapshot();
    const base = { user_id: userId, member_id: memberId, provider: 'hdfc', login_mode_cap: null, created_at: '2026-12-01T00:00:00.000Z' };
    state.provider_logins = [
      { ...base, id: 'aaaaaaaa-4444-4444-8444-000000000001', label: 'A', login_mode: null, sort_order: 0 },
      { ...base, id: 'aaaaaaaa-4444-4444-8444-000000000002', label: 'B', login_mode: 'bogus', sort_order: 1 },
      { ...base, id: 'aaaaaaaa-4444-4444-8444-000000000003', label: 'C', login_mode: 'autofill', sort_order: 2 },
      { ...base, id: 'aaaaaaaa-4444-4444-8444-000000000004', label: 'D', login_mode: 'auto', sort_order: 3 },
      { ...base, id: 'aaaaaaaa-4444-4444-8444-000000000005', label: 'E', login_mode: 'user_types', sort_order: 4 },
    ];
    fake.reset(state);
    const rows = await listRefreshLogins(fake as unknown as Db, userId);
    expect(rows.map((r) => [r.label, r.loginMode])).toEqual([
      ['A', 'user_types'],
      ['B', 'user_types'],
      ['C', 'autofill'],
      ['D', 'auto'],
      ['E', 'user_types'],
    ]);
  });
});
