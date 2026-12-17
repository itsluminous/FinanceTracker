/**
 * Home and Member detail read the totals again, without a loading flash,
 * when typed balances are saved elsewhere on the page.
 */
import { vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { useFamilyData } from '@/hooks/use-family-data';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { addMyTypedAccount } from '@/lib/db/typed-accounts';
import { localToday } from '@/lib/db/dates';
import type { Db } from '@/lib/db/types';
import { latestTotal } from '@/lib/home-data';
import { notifyValuesChanged } from '@/lib/values-changed';

it('reads the totals again on the values-changed signal and keeps the old ones on screen meanwhile', async () => {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed());
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  const userId = (data as { user: { id: string } }).user.id;
  session.db = fake as unknown as Db;
  session.user = { id: userId, email: 'asha@example.com' };
  const { result } = renderHook(() => useFamilyData());
  await waitFor(() => expect(result.current.data.kind).toBe('ready'));
  const ready = result.current.data;
  if (ready.kind !== 'ready') throw new Error('not ready');
  const member = ready.membership.memberId;
  const before = latestTotal(ready.history, member);

  const today = localToday();
  const added = await addMyTypedAccount(session.db as Db, userId, { provider: 'bank_of_baroda', category: 'fixed_deposits', name: 'FD', valuePaise: 7_00, date: today }, 'Earlier total');
  expect(added.ok).toBe(true);
  const kinds: string[] = [];
  act(() => notifyValuesChanged());
  kinds.push(result.current.data.kind);
  await waitFor(() => {
    const d = result.current.data;
    expect(d.kind === 'ready' && latestTotal(d.history, member)).toBe(before + 7_00);
  });
  expect(kinds).not.toContain('loading');
});
