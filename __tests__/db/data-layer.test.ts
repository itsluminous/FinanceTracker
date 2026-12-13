import { describe, expect, it } from 'vitest';
import { createFamily, getMyMembership, renameFamily } from '@/lib/db/families';
import { acceptInvitation, declineInvitation, fetchPendingInvitations } from '@/lib/db/invitations';
import {
  claimPlaceholder,
  inviteMember,
  invitePlaceholder,
  leaveFamily,
  listFamilyMembers,
  normalizeEmail,
  restoreMember,
  revokeMember,
} from '@/lib/db/members';
import { familyDailyTotals, readCategoryValues, readMyLatestValues, saveMyCategoryValues, sumByDay } from '@/lib/db/values';
import { toErrorCode } from '@/lib/db/types';
import { membershipRow, recordingDb } from './recording-db';

const ME = 'user-me';
const OTHER = 'user-other';

describe('getMyMembership', () => {
  it('asks family_members for the caller own active row only', async () => {
    const { db, queries } = recordingDb([{ data: [membershipRow({ id: 'm-1', userId: ME })], error: null }]);
    const result = await getMyMembership(db, ME);
    expect(result).toEqual({
      ok: true,
      value: { memberId: 'm-1', familyId: 'family-1', familyName: 'Test family', displayName: 'Test person', level: 'member' },
    });
    expect(queries).toHaveLength(1);
    expect(queries[0].table).toBe('family_members');
    expect(queries[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'user_id', ME],
        ['eq', 'status', 'active'],
        ['is', 'deleted_at', null],
      ]),
    );
  });

  it('ignores rows RLS returned that name someone else, as an admin sees them', async () => {
    const { db } = recordingDb([{ data: [membershipRow({ id: 'm-2', userId: OTHER })], error: null }]);
    expect(await getMyMembership(db, ME)).toEqual({ ok: true, value: null });
  });

  it('reports a failed read as an error, never as "no family"', async () => {
    const { db } = recordingDb([{ data: null, error: { code: 'PGRST301', message: 'JWT expired' } }]);
    expect(await getMyMembership(db, ME)).toEqual({ ok: false, error: 'signed_out' });
  });
});

describe('createFamily', () => {
  it('calls the create_family RPC with trimmed names', async () => {
    const { db, rpcs } = recordingDb([{ data: 'family-new', error: null }]);
    expect(await createFamily(db, '  The Test family ', ' Asha ')).toEqual({ ok: true, value: 'family-new' });
    expect(rpcs).toEqual([{ name: 'create_family', args: { p_name: 'The Test family', p_display_name: 'Asha' } }]);
  });

  it('refuses empty or long names without calling the database', async () => {
    const { db, rpcs } = recordingDb();
    expect(await createFamily(db, '  ', 'Asha')).toEqual({ ok: false, error: 'invalid' });
    expect(await createFamily(db, 'x'.repeat(101), 'Asha')).toEqual({ ok: false, error: 'invalid' });
    expect(await createFamily(db, 'Family', '')).toEqual({ ok: false, error: 'invalid' });
    expect(rpcs).toHaveLength(0);
  });

  it('maps "already in a family" from the database', async () => {
    const { db } = recordingDb([{ data: null, error: { code: '23505', message: 'You are already in a family.' } }]);
    expect(await createFamily(db, 'Family', 'Asha')).toEqual({ ok: false, error: 'already_in_family' });
  });
});

describe('invitations', () => {
  it('reads only the caller own pending rows and drops anything else RLS returns', async () => {
    const rows = [
      { id: 'i-1', family_id: 'f-1', display_name: 'Me', status: 'invited', user_id: ME, deleted_at: null, families: { name: 'One' } },
      { id: 'i-2', family_id: 'f-1', display_name: 'Them', status: 'invited', user_id: OTHER, deleted_at: null, families: { name: 'One' } },
      { id: 'i-3', family_id: 'f-2', display_name: 'Unlinked', status: 'invited', user_id: null, deleted_at: null, families: null },
    ];
    const { db, queries } = recordingDb([{ data: rows, error: null }]);
    const pending = await fetchPendingInvitations(db, ME);
    expect(pending).toEqual({ ok: true, value: [{ id: 'i-1', familyId: 'f-1', displayName: 'Me', familyName: 'One' }] });
    expect(queries[0].table).toBe('family_members');
    expect(queries[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'user_id', ME],
        ['eq', 'status', 'invited'],
        ['is', 'deleted_at', null],
      ]),
    );
  });

  it('reports a failed read as an error, never as no invitations', async () => {
    const { db } = recordingDb([{ data: null, error: { code: '500', message: 'boom' } }]);
    const result = await fetchPendingInvitations(db, ME);
    expect(result.ok).toBe(false);
  });

  it('accepts by changing only the status of the caller own invited row', async () => {
    const { db, queries } = recordingDb([{ data: [{ id: 'i-1', status: 'active', user_id: ME }], error: null }]);
    expect(await acceptInvitation(db, 'i-1', ME)).toEqual({ ok: true, value: undefined });
    expect(queries[0]).toMatchObject({ table: 'family_members', op: 'update', payload: { status: 'active' } });
    expect(queries[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'id', 'i-1'],
        ['eq', 'user_id', ME],
        ['eq', 'status', 'invited'],
      ]),
    );
  });

  it('counts an accept only when the row reads back active', async () => {
    const { db } = recordingDb([
      { data: [], error: null },
      { data: { id: 'i-1', status: 'invited', user_id: ME }, error: null },
    ]);
    expect(await acceptInvitation(db, 'i-1', ME)).toEqual({ ok: false, error: 'not_found' });
  });

  it('declines with status declined and the same filters', async () => {
    const { db, queries } = recordingDb([{ data: [{ id: 'i-1', status: 'declined', user_id: ME }], error: null }]);
    expect(await declineInvitation(db, 'i-1', ME)).toEqual({ ok: true, value: undefined });
    expect(queries[0].payload).toEqual({ status: 'declined' });
    expect(queries[0].filters).toEqual(expect.arrayContaining([['eq', 'user_id', ME]]));
  });
});

describe('members', () => {
  it('lists one family, without removed rows', async () => {
    const { db, queries } = recordingDb([{ data: [], error: null }]);
    await listFamilyMembers(db, 'f-1');
    expect(queries[0].filters).toEqual(expect.arrayContaining([['eq', 'family_id', 'f-1'], ['is', 'deleted_at', null]]));
  });

  it('invites by email as an invited row, never with a user id or as active', async () => {
    const { db, queries } = recordingDb([{ data: [{ id: 'n', family_id: 'f-1', status: 'invited' }], error: null }]);
    await inviteMember(db, 'f-1', { email: ' Neha@Example.com ', displayName: ' Neha ', level: 'member' });
    expect(queries[0]).toMatchObject({
      table: 'family_members',
      op: 'insert',
      payload: { family_id: 'f-1', invited_email: 'neha@example.com', display_name: 'Neha', level: 'member', status: 'invited' },
    });
    expect(queries[0].payload).not.toHaveProperty('user_id');
  });

  it('maps a duplicate email to duplicate, not to "already in a family"', async () => {
    const { db } = recordingDb([{ data: null, error: { code: '23505', message: 'duplicate key' } }]);
    expect(await inviteMember(db, 'f-1', { email: 'a@b.c', displayName: 'A', level: 'member' })).toEqual({
      ok: false,
      error: 'duplicate',
    });
  });

  it('revokes, restores and invites a placeholder by status changes only', async () => {
    const { db, queries } = recordingDb([
      { data: [{ id: 'x', status: 'revoked' }], error: null },
      { data: [{ id: 'x', status: 'invited' }], error: null },
      { data: [{ id: 'p', status: 'invited' }], error: null },
    ]);
    await revokeMember(db, 'x');
    await restoreMember(db, 'x');
    await invitePlaceholder(db, 'p', 'Meera@example.com');
    expect(queries.map((q) => q.payload)).toEqual([
      { status: 'revoked' },
      { status: 'invited' },
      { invited_email: 'meera@example.com', status: 'invited' },
    ]);
    expect(queries[0].filters).toEqual(expect.arrayContaining([['in', 'status', ['active', 'invited']]]));
    expect(queries[1].filters).toEqual(expect.arrayContaining([['in', 'status', ['revoked', 'declined']]]));
    expect(queries[2].filters).toEqual(expect.arrayContaining([['in', 'status', ['placeholder']]]));
  });

  it('leaves from the caller own active row, found by user id', async () => {
    const { db, queries } = recordingDb([
      { data: [membershipRow({ id: 'm-1', userId: ME })], error: null },
      { data: null, error: null },
      { data: [], error: null },
    ]);
    expect(await leaveFamily(db, ME)).toEqual({ ok: true, value: undefined });
    const update = queries[1];
    expect(update).toMatchObject({ op: 'update', payload: { status: 'placeholder', user_id: null, invited_email: null } });
    expect(update.filters).toEqual(
      expect.arrayContaining([['eq', 'id', 'm-1'], ['eq', 'user_id', ME], ['eq', 'status', 'active']]),
    );
    expect(update.columns).toBeNull();
  });

  it('claims a placeholder through the RPC', async () => {
    const { db, rpcs } = recordingDb([{ data: 'p', error: null }]);
    expect(await claimPlaceholder(db, 'p')).toEqual({ ok: true, value: 'p' });
    expect(rpcs).toEqual([{ name: 'claim_placeholder', args: { p_placeholder: 'p' } }]);
  });

  it('normalizes emails like the schema', () => {
    expect(normalizeEmail('  A@B.Co ')).toBe('a@b.co');
    expect(normalizeEmail('not an email')).toBeNull();
    expect(normalizeEmail('a@b@c')).toBeNull();
  });
});

describe('values', () => {
  it('saves for the caller own member only: the member id comes from their membership', async () => {
    const { db, queries, rpcs } = recordingDb([
      { data: [membershipRow({ id: 'm-mine', userId: ME })], error: null },
      { data: 2, error: null },
    ]);
    const result = await saveMyCategoryValues(db, ME, '2026-12-13', { bank_balance: 1234500, ppf: 0 });
    expect(result).toEqual({ ok: true, value: 2 });
    expect(queries[0].filters).toEqual(expect.arrayContaining([['eq', 'user_id', ME]]));
    expect(rpcs).toEqual([
      {
        name: 'save_category_values',
        args: { p_member: 'm-mine', p_date: '2026-12-13', p_values: { bank_balance: 1234500, ppf: 0 }, p_source: 'manual' },
      },
    ]);
  });

  it('has no way to name another member', () => {
    // The signature is (db, userId, date, values): no member id parameter.
    expect(saveMyCategoryValues.length).toBe(4);
  });

  it('refuses bad input before any call', async () => {
    const { db, queries, rpcs } = recordingDb();
    expect(await saveMyCategoryValues(db, ME, '2026-13-01', { ppf: 1 })).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyCategoryValues(db, ME, '2026-12-13', { ppf: 1.5 })).toEqual({ ok: false, error: 'invalid' });
    expect(
      await saveMyCategoryValues(db, ME, '2026-12-13', { not_a_category: 1 } as unknown as Record<string, number>),
    ).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyCategoryValues(db, ME, '2026-12-13', {})).toEqual({ ok: false, error: 'invalid' });
    expect(queries).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it('does not save when the caller has no family', async () => {
    const { db, rpcs } = recordingDb([{ data: [], error: null }]);
    expect(await saveMyCategoryValues(db, ME, '2026-12-13', { ppf: 1 })).toEqual({ ok: false, error: 'not_found' });
    expect(rpcs).toHaveLength(0);
  });

  it('reads the latest day of the caller own values', async () => {
    const { db, queries } = recordingDb([
      { data: [membershipRow({ id: 'm-1', userId: ME })], error: null },
      { data: [{ value_date: '2026-12-01' }], error: null },
      {
        data: [
          { category: 'ppf', value_paise: 100, member_id: 'm-1', value_date: '2026-12-01' },
          { category: 'nps', value_paise: 5, member_id: 'm-other', value_date: '2026-12-01' },
        ],
        error: null,
      },
    ]);
    expect(await readMyLatestValues(db, ME)).toEqual({ ok: true, value: { date: '2026-12-01', values: { ppf: 100 } } });
    expect(queries[1]).toMatchObject({ table: 'category_values' });
    expect(queries[1].filters).toEqual(expect.arrayContaining([['eq', 'member_id', 'm-1']]));
  });

  it('reads category values for the given members and range', async () => {
    const { db, queries } = recordingDb([{ data: [], error: null }]);
    await readCategoryValues(db, ['a', 'b'], '2026-01-01', '2026-12-31');
    expect(queries[0].table).toBe('category_values');
    expect(queries[0].filters).toEqual(
      expect.arrayContaining([
        ['in', 'member_id', ['a', 'b']],
        ['gte', 'value_date', '2026-01-01'],
        ['lte', 'value_date', '2026-12-31'],
      ]),
    );
  });

  it('reads family totals through the family_daily_totals RPC', async () => {
    const { db, rpcs } = recordingDb([
      { data: [{ member_id: 'a', value_date: '2026-12-01', category: 'ppf', value_paise: 10 }], error: null },
    ]);
    const result = await familyDailyTotals(db, 'f-1', null, '2026-01-01', null);
    const args = { p_family: 'f-1', p_members: null, p_from: '2026-01-01', p_to: null };
    const page = (from: number) => [['order', 'member_id'], ['order', 'value_date'], ['order', 'category'], ['range', from, from + 999]];
    // The first page holds the one row; the second, empty page ends the read.
    expect(rpcs).toEqual([
      { name: 'family_daily_totals', args, filters: page(0) },
      { name: 'family_daily_totals', args, filters: page(1) },
    ]);
    expect(result).toEqual({ ok: true, value: [{ memberId: 'a', date: '2026-12-01', category: 'ppf', valuePaise: 10 }] });
  });

  it('reads family totals past the API row cap, page by page, and fails on a failed page', async () => {
    const row = (n: number) => ({ member_id: 'a', value_date: `2026-01-${String((n % 28) + 1).padStart(2, '0')}`, category: 'ppf', value_paise: n });
    const full = Array.from({ length: 1000 }, (_, n) => row(n));
    const { db } = recordingDb([{ data: full, error: null }, { data: [row(1000)], error: null }, { data: [], error: null }]);
    const all = await familyDailyTotals(db, 'f-1', null, null, null);
    expect(all.ok && all.value.length).toBe(1001);

    const broken = recordingDb([{ data: full, error: null }, { data: null, error: { code: '57014', message: 'timeout' } }]);
    const partial = await familyDailyTotals(broken.db, 'f-1', null, null, null);
    expect(partial.ok).toBe(false);

    // A page with no body and no error is a failure too, never the end of the history.
    const empty = recordingDb([{ data: full, error: null }, { data: null, error: null }]);
    expect((await familyDailyTotals(empty.db, 'f-1', null, null, null)).ok).toBe(false);
  });

  it('sums only the ticked members per day', () => {
    const values = [
      { memberId: 'a', date: '2026-12-02', category: 'ppf' as const, valuePaise: 10 },
      { memberId: 'b', date: '2026-12-02', category: 'ppf' as const, valuePaise: 5 },
      { memberId: 'a', date: '2026-12-01', category: 'nps' as const, valuePaise: 1 },
    ];
    expect(sumByDay(values, new Set(['a']))).toEqual([
      { date: '2026-12-01', totalPaise: 1 },
      { date: '2026-12-02', totalPaise: 10 },
    ]);
  });
});

describe('renameFamily', () => {
  it('updates families by id', async () => {
    const { db, queries } = recordingDb([{ data: [{ id: 'f-1' }], error: null }]);
    expect(await renameFamily(db, 'f-1', ' New ')).toEqual({ ok: true, value: undefined });
    expect(queries[0]).toMatchObject({ table: 'families', op: 'update', payload: { name: 'New' } });
  });
});

describe('toErrorCode', () => {
  it('maps the schema SQLSTATEs and network failures', () => {
    expect(toErrorCode({ code: '28000' })).toBe('signed_out');
    expect(toErrorCode({ code: '23505' })).toBe('already_in_family');
    expect(toErrorCode({ code: '23514' })).toBe('last_admin');
    expect(toErrorCode({ code: '42501' })).toBe('not_allowed');
    expect(toErrorCode({ code: '22023' })).toBe('invalid');
    expect(toErrorCode(new TypeError('Failed to fetch'))).toBe('network');
    expect(toErrorCode({ code: 'XX000', message: 'secret detail' })).toBe('unknown');
    expect(toErrorCode(null)).toBe('unknown');
  });
});
