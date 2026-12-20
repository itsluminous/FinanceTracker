/**
 * The shared policy store tells listeners after each write (D1-C2), so a Settings card can read the
 * cap again while a run caps the login. Made-up rows on the dev preview's fake (D2-S5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { capAfterSecurityPrompt } from '@/lib/refresh/policy';
import { appPolicyStore, onLoginPolicyWritten } from '../app-policy-store';

let fake: FakeSupabase;
let loginId: string;
const unsubs: Array<() => void> = [];

beforeEach(async () => {
  localStorage.clear();
  fake = new FakeSupabase(memoryStorage(), previewSeed);
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  const userId = (data as { user: { id: string } }).user.id;
  const member = fake.snapshot().family_members.find((m) => m.user_id === userId && m.status === 'active')!;
  const ins = await (fake as unknown as Db).from('provider_logins').insert({ member_id: member.id, provider: 'hdfc', label: 'Savings', login_mode: 'auto' }).select('id');
  loginId = (ins.data as { id: string }[])[0].id;
});
afterEach(() => {
  while (unsubs.length) unsubs.pop()!();
});

const db = () => fake as unknown as Db;
const listen = (fn: (id: string) => void) => {
  const off = onLoginPolicyWritten(fn);
  unsubs.push(off);
  return off;
};
const row = () => (fake.snapshot().provider_logins ?? []).find((l) => l.id === loginId)!;

describe('onLoginPolicyWritten', () => {
  it('a listener that throws does not fail the write, and the cap reaches the row', async () => {
    const seen = vi.fn();
    listen(() => {
      throw new Error('screen bug');
    });
    listen(seen);
    await appPolicyStore(db()).setLoginPolicy(capAfterSecurityPrompt(loginId, Date.now()));
    expect(row().login_mode_cap).toBe('user_types');
    expect(seen).toHaveBeenCalledWith(loginId);
  });

  it('a write the database refuses still notifies, and still rejects', async () => {
    const seen = vi.fn();
    listen(seen);
    const state = fake.snapshot();
    state.offline = true;
    fake.reset(state);
    await expect(appPolicyStore(db()).setLoginPolicy(capAfterSecurityPrompt(loginId, Date.now()))).rejects.toBeDefined();
    expect(seen).toHaveBeenCalledWith(loginId);
  });

  it('unsubscribe stops the calls', async () => {
    const seen = vi.fn();
    const off = listen(seen);
    off();
    await appPolicyStore(db()).setLoginPolicy(capAfterSecurityPrompt(loginId, Date.now()));
    expect(seen).not.toHaveBeenCalled();
  });
});
