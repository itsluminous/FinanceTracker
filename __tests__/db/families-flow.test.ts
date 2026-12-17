import { describe, expect, it } from 'vitest';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { createFamily, getMyMembership } from '@/lib/db/families';
import { acceptInvitation, declineInvitation, fetchPendingInvitations } from '@/lib/db/invitations';
import { leaveFamily, listFamilyMembers } from '@/lib/db/members';
import { familyDailyTotals, saveMyCategoryValues, saveMyDayValues } from '@/lib/db/values';
import { clearLegacyStorage, isPublicRoute, landingFor, resolveLanding } from '@/lib/landing';
import { listValueDates, readDayValues } from '@/lib/db/day-values';

async function signedInAs(email: string) {
  const fake = new FakeSupabase(memoryStorage(), previewSeed);
  const db = fake as unknown as Db;
  const { error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  return { fake, db };
}

describe('landingFor', () => {
  it.each([
    [{ signedIn: false, pendingInvitations: 3, hasFamily: true }, '/auth/login'],
    [{ signedIn: true, pendingInvitations: 1, hasFamily: false }, '/invitations'],
    [{ signedIn: true, pendingInvitations: 1, hasFamily: true }, '/invitations'],
    [{ signedIn: true, pendingInvitations: 0, hasFamily: false }, '/family/new'],
    [{ signedIn: true, pendingInvitations: 0, hasFamily: true }, '/'],
    [{ signedIn: true, pendingInvitations: 0, hasFamily: null }, '/'],
    [{ signedIn: true, pendingInvitations: null, hasFamily: false }, '/invitations'],
    [{ signedIn: true, pendingInvitations: null, hasFamily: null }, '/invitations'],
    [{ signedIn: true, pendingInvitations: null, hasFamily: true }, '/'],
  ] as const)('%o goes to %s', (facts, route) => {
    expect(landingFor(facts)).toBe(route);
  });
});

describe('resolveLanding against made-up families', () => {
  it('sends a signed-out visitor to sign in', async () => {
    const fake = new FakeSupabase(memoryStorage(), previewSeed);
    expect(await resolveLanding(fake as unknown as Db)).toBe('/auth/login');
  });

  it('sends an account with invitations to the invitations page', async () => {
    const { db } = await signedInAs('kabir@example.com');
    expect(await resolveLanding(db)).toBe('/invitations');
  });

  it('sends an account with no family and no invitations to create a family', async () => {
    const { db } = await signedInAs('dev@example.com');
    expect(await resolveLanding(db)).toBe('/family/new');
  });

  it('sends a member with no invitations home', async () => {
    const { db } = await signedInAs('asha@example.com');
    expect(await resolveLanding(db)).toBe('/');
  });

  it('sends a new sign-up with an invitation to the invitations page once signed in', async () => {
    const fake = new FakeSupabase(memoryStorage(), previewSeed);
    const signUp = await fake.auth.signUp({ email: 'neha@example.com', password: PREVIEW_PASSWORD });
    expect(signUp.data.session).toBeNull();
    await fake.auth.signInWithPassword({ email: 'neha@example.com', password: PREVIEW_PASSWORD });
    expect(await resolveLanding(fake as unknown as Db)).toBe('/invitations');
    // Signing up only linked the invitation. It is still pending.
    const row = fake.snapshot().family_members.find((m) => m.id === PREVIEW_IDS.nehaInvite);
    expect(row?.status).toBe('invited');
  });

  it('sends an offline session back to sign in, never to create a family', async () => {
    const { fake, db } = await signedInAs('asha@example.com');
    const state = fake.snapshot();
    state.offline = true;
    fake.reset(state);
    expect(await resolveLanding(db)).toBe('/auth/login');
  });
});

describe('invitation flow against made-up families', () => {
  it('accepts an invitation and the person becomes an active member', async () => {
    const { db } = await signedInAs('kabir@example.com');
    const result = await fetchPendingInvitations(db, PREVIEW_IDS.kabir);
    const pending = result.ok ? result.value : [];
    expect(pending.map((p) => p.familyName).sort()).toEqual(['The Iyer family', 'The Sharma family']);
    const sharma = pending.find((p) => p.familyId === PREVIEW_IDS.sharma)!;
    expect(await acceptInvitation(db, sharma.id, PREVIEW_IDS.kabir)).toEqual({ ok: true, value: undefined });
    const membership = await getMyMembership(db, PREVIEW_IDS.kabir);
    expect(membership.ok && membership.value?.familyName).toBe('The Sharma family');
  });

  it('refuses a second family on accept, and keeps the invitation', async () => {
    const { db, fake } = await signedInAs('ravi@example.com');
    const result = await fetchPendingInvitations(db, PREVIEW_IDS.ravi);
    const [iyer] = result.ok ? result.value : [];
    expect(await acceptInvitation(db, iyer.id, PREVIEW_IDS.ravi)).toEqual({ ok: false, error: 'already_in_family' });
    expect(fake.snapshot().family_members.find((m) => m.id === iyer.id)?.status).toBe('invited');
  });

  it('declines an invitation', async () => {
    const { db } = await signedInAs('kabir@example.com');
    const before = await fetchPendingInvitations(db, PREVIEW_IDS.kabir);
    const [first] = before.ok ? before.value : [];
    expect(await declineInvitation(db, first.id, PREVIEW_IDS.kabir)).toEqual({ ok: true, value: undefined });
    const after = await fetchPendingInvitations(db, PREVIEW_IDS.kabir);
    expect(after.ok && after.value).toHaveLength(1);
  });

  it('cannot accept someone else invitation', async () => {
    const { db } = await signedInAs('kabir@example.com');
    expect(await acceptInvitation(db, PREVIEW_IDS.nehaInvite, PREVIEW_IDS.kabir)).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('families against made-up data', () => {
  it('creates a family with the caller as its first admin', async () => {
    const { db } = await signedInAs('dev@example.com');
    const created = await createFamily(db, 'The Test family', 'Dev');
    expect(created.ok).toBe(true);
    const membership = await getMyMembership(db, PREVIEW_IDS.dev);
    expect(membership).toMatchObject({ ok: true, value: { familyName: 'The Test family', level: 'admin' } });
  });

  it('refuses a second family', async () => {
    const { db } = await signedInAs('asha@example.com');
    expect(await createFamily(db, 'Another', 'Asha')).toEqual({ ok: false, error: 'already_in_family' });
  });

  it('lets a member leave, and keeps their history as a placeholder', async () => {
    const { db, fake } = await signedInAs('ravi@example.com');
    expect(await leaveFamily(db, PREVIEW_IDS.ravi)).toEqual({ ok: true, value: undefined });
    const row = fake.snapshot().family_members.find((m) => m.id === PREVIEW_IDS.raviMember);
    expect(row).toMatchObject({ status: 'placeholder', user_id: null });
    expect(fake.snapshot().category_values.some((v) => v.member_id === PREVIEW_IDS.raviMember)).toBe(true);
  });

  it('stops the last admin from leaving', async () => {
    const { db } = await signedInAs('asha@example.com');
    expect(await leaveFamily(db, PREVIEW_IDS.asha)).toEqual({ ok: false, error: 'last_admin' });
  });

  it('shows a member the whole family and its totals', async () => {
    const { db } = await signedInAs('ravi@example.com');
    const members = await listFamilyMembers(db, PREVIEW_IDS.sharma);
    expect(members.ok && members.value.map((m) => m.displayName)).toEqual(['Asha', 'Ravi', 'Meera', 'Kabir', 'Neha']);
    const totals = await familyDailyTotals(db, PREVIEW_IDS.sharma, null, null, null);
    expect(totals.ok && totals.value.length).toBe(4);
  });

  it('shows a non-member nothing of another family', async () => {
    const { db } = await signedInAs('priya@example.com');
    const members = await listFamilyMembers(db, PREVIEW_IDS.sharma);
    expect(members).toEqual({ ok: true, value: [] });
    const totals = await familyDailyTotals(db, PREVIEW_IDS.sharma, null, null, null);
    expect(totals).toEqual({ ok: true, value: [] });
  });

  it('saves values only into the caller own member row', async () => {
    const { db, fake } = await signedInAs('ravi@example.com');
    expect(await saveMyCategoryValues(db, PREVIEW_IDS.ravi, '2026-12-13', { nps: 4200 })).toEqual({ ok: true, value: 1 });
    const saved = fake.snapshot().category_values.filter((v) => v.value_date === '2026-12-13');
    expect(saved).toEqual([expect.objectContaining({ member_id: PREVIEW_IDS.raviMember, category: 'nps', value_paise: 4200 })]);
  });
});

describe('routes and storage', () => {
  it('lets only sign in skip the session check outside next dev', () => {
    expect(isPublicRoute('/auth/login')).toBe(true);
    expect(isPublicRoute('/auth/login/')).toBe(true);
    // Dev previews are public only under next dev. Tests run as NODE_ENV=test.
    expect(isPublicRoute('/dev/preview')).toBe(false);
    expect(isPublicRoute('/')).toBe(false);
    expect(isPublicRoute('/invitations')).toBe(false);
    expect(isPublicRoute('/family/new')).toBe(false);
    expect(isPublicRoute('/developer')).toBe(false);
    expect(isPublicRoute(null)).toBe(false);
  });

  it('removes the old app keys that held amounts or the user object, and keeps the rest', () => {
    localStorage.clear();
    localStorage.setItem('auth-state-cache', '{"user":{}}');
    localStorage.setItem('finance-assistant-session', '{}');
    localStorage.setItem('financial-entry-draft-abc', '{"bank_balance":1}');
    localStorage.setItem('pft_cache_entries', '[]');
    localStorage.setItem('finance-tracker-theme', 'dark');
    localStorage.setItem('sb-project-auth-token', '{}');
    localStorage.setItem('sb-project-auth-token-code-verifier', 'x');
    localStorage.setItem('pf-auth', '{}');
    clearLegacyStorage(localStorage);
    // The old default-key session goes. The new app's own session stays.
    expect(Object.keys(localStorage).sort()).toEqual(['finance-tracker-theme', 'pf-auth']);
  });
});

describe('day-wise data against made-up families', () => {
  it('saves a past day, then lists it and reads it back', async () => {
    const { db } = await signedInAs('ravi@example.com');
    expect(await saveMyDayValues(db, PREVIEW_IDS.ravi, '2024-01-15', { ppf: 990000 }, '2026-12-13')).toEqual({ ok: true, value: 1 });
    const listed = await listValueDates(db, [PREVIEW_IDS.raviMember]);
    expect(listed.ok && listed.value.dates).toContain('2024-01-15');
    if (listed.ok) expect([...listed.value.dates].sort().reverse()).toEqual(listed.value.dates);
    const day = await readDayValues(db, [PREVIEW_IDS.raviMember], '2024-01-15');
    expect(day.ok && day.value[0].categories.ppf).toEqual({ categoryPaise: 990000, holdingsPaise: null, effectivePaise: 990000, editable: true });
  });
});

describe('the preview fake and refresh tables', () => {
  it('reads refresh runs, refresh steps and holding values as none, and still refuses an unknown table', async () => {
    const { fake } = await signedInAs('asha@example.com');
    // Untyped on purpose: the unknown table below is not in the schema types.
    const db = fake as unknown as { from: (table: string) => { select: (cols: string) => Promise<{ data: unknown; error: { code?: string } | null }> } };
    for (const table of ['refresh_runs', 'refresh_steps', 'holding_values']) {
      const { data, error } = await db.from(table).select('*');
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    const { error } = await db.from('no_such_table').select('*');
    expect(error?.code).toBe('42P01');
  });
});
