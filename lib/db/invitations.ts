/**
 * The signed-in user's pending invitations, after Samaroh's invitations.ts.
 *
 * The schema links an invitation to an account only by its confirmed email
 * (schema D3), so a pending row always carries the invitee's user_id. Nothing
 * here matches by email. Accept and decline change only the caller's own row,
 * and the guard trigger lets that row change nothing but its status.
 */
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';

export interface PendingInvitation {
  /** family_members row id. */
  id: string;
  familyId: string;
  /** The name an admin gave the invitee in that family. */
  displayName: string;
  /** Null when the family could not be read. */
  familyName: string | null;
}

interface InviteRow {
  id: string;
  family_id: string;
  display_name: string;
  status: string;
  user_id: string | null;
  deleted_at: string | null;
  families: { name?: string } | { name?: string }[] | null;
}

/**
 * The caller's own pending invitations. A failed read is an error, never an
 * empty list, so the app does not offer to create a family to someone who
 * may have an invitation waiting. An admin can read every pending row of
 * their own family, so rows are kept only when they name this user.
 */
export async function fetchPendingInvitations(db: Db, userId: string): Promise<DbResult<PendingInvitation[]>> {
  try {
    const { data, error } = await db
      .from('family_members')
      .select('id, family_id, display_name, status, user_id, deleted_at, families(name)')
      .eq('user_id', userId)
      .eq('status', 'invited')
      .is('deleted_at', null);
    if (error) return fail(toErrorCode(error));
    const rows = ((data ?? []) as unknown as InviteRow[])
      .filter((row) => row.user_id === userId && row.status === 'invited' && row.deleted_at === null)
      .map((row) => {
        const family = Array.isArray(row.families) ? row.families[0] : row.families;
        return {
          id: row.id,
          familyId: row.family_id,
          displayName: row.display_name,
          familyName: family?.name ?? null,
        };
      });
    return ok(rows);
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

async function answer(
  db: Db,
  invitationId: string,
  userId: string,
  status: 'active' | 'declined',
): Promise<DbResult<void>> {
  try {
    const { data, error } = await db
      .from('family_members')
      .update({ status })
      .eq('id', invitationId)
      .eq('user_id', userId)
      .eq('status', 'invited')
      .is('deleted_at', null)
      .select('id, status, user_id');
    if (error) return fail(toErrorCode(error));
    const row = (data ?? []).find((r) => r.id === invitationId);
    if (row) return row.status === status && row.user_id === userId ? ok(undefined) : fail('unknown');
    // Nothing matched. Read the row back in case it was already answered.
    const { data: current, error: readError } = await db
      .from('family_members')
      .select('id, status, user_id')
      .eq('id', invitationId)
      .maybeSingle();
    if (readError) return fail(toErrorCode(readError));
    return current?.status === status && current.user_id === userId ? ok(undefined) : fail('not_found');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** Accept: the caller's own invited row becomes active. Counts only when it reads back active. */
export function acceptInvitation(db: Db, invitationId: string, userId: string): Promise<DbResult<void>> {
  return answer(db, invitationId, userId, 'active');
}

/** Decline: the caller's own invited row becomes declined. An admin can invite again later. */
export function declineInvitation(db: Db, invitationId: string, userId: string): Promise<DbResult<void>> {
  return answer(db, invitationId, userId, 'declined');
}
