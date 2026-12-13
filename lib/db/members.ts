import type { MemberLevel, MemberStatus } from '@/lib/database.types';
import { getMyMembership } from '@/lib/db/families';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';

export interface FamilyMember {
  id: string;
  displayName: string;
  level: MemberLevel;
  status: MemberStatus;
  userId: string | null;
  invitedEmail: string | null;
}

interface MemberRow {
  id: string;
  family_id: string;
  display_name: string;
  level: MemberLevel;
  status: MemberStatus;
  user_id: string | null;
  invited_email: string | null;
}

const MEMBER_COLUMNS = 'id, family_id, display_name, level, status, user_id, invited_email';

/** Lowercase and trim an email the way the schema stores it. Null when it is not an email. */
export function normalizeEmail(email: string): string | null {
  const value = email.trim().toLowerCase();
  if (value.length < 3 || value.length > 320) return null;
  if (!/^[^@\s]+@[^@\s]+$/.test(value)) return null;
  return value;
}

function cleanName(name: string): string | null {
  const value = name.trim();
  return value.length >= 1 && value.length <= 200 ? value : null;
}

/** A unique-key clash on an invite means the email is already on another row of this family. */
function emailError(error: unknown) {
  const code = toErrorCode(error);
  return code === 'already_in_family' ? 'duplicate' : code;
}

function toMember(row: MemberRow): FamilyMember {
  return {
    id: row.id,
    displayName: row.display_name,
    level: row.level,
    status: row.status,
    userId: row.user_id,
    invitedEmail: row.invited_email,
  };
}

/** Everyone in one family who is not removed. RLS returns rows only to its active members. */
export async function listFamilyMembers(db: Db, familyId: string): Promise<DbResult<FamilyMember[]>> {
  try {
    const { data, error } = await db
      .from('family_members')
      .select(MEMBER_COLUMNS)
      .eq('family_id', familyId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });
    if (error) return fail(toErrorCode(error));
    return ok(((data ?? []) as MemberRow[]).filter((r) => r.family_id === familyId).map(toMember));
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/**
 * Update one member row and return it, or not_allowed when no row matched
 * (RLS hid it, or its status was not one the change starts from).
 */
async function updateMember(
  db: Db,
  memberId: string,
  fromStatuses: MemberStatus[],
  changes: { status?: MemberStatus; level?: MemberLevel; invited_email?: string; display_name?: string },
): Promise<DbResult<FamilyMember>> {
  try {
    const { data, error } = await db
      .from('family_members')
      .update(changes)
      .eq('id', memberId)
      .in('status', fromStatuses)
      .is('deleted_at', null)
      .select(MEMBER_COLUMNS);
    if (error) return fail(toErrorCode(error));
    const row = ((data ?? []) as MemberRow[]).find((r) => r.id === memberId);
    return row ? ok(toMember(row)) : fail('not_allowed');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/**
 * An admin invites someone by email. The row starts as invited. If the email
 * already has a confirmed account, the database links it, and it stays
 * invited until that person taps Accept.
 */
export async function inviteMember(
  db: Db,
  familyId: string,
  input: { email: string; displayName: string; level: MemberLevel },
): Promise<DbResult<FamilyMember>> {
  const email = normalizeEmail(input.email);
  const name = cleanName(input.displayName);
  if (!email || !name) return fail('invalid');
  try {
    const { data, error } = await db
      .from('family_members')
      .insert({ family_id: familyId, invited_email: email, display_name: name, level: input.level, status: 'invited' })
      .select(MEMBER_COLUMNS);
    if (error) return fail(emailError(error));
    const row = ((data ?? []) as MemberRow[])[0];
    return row ? ok(toMember(row)) : fail('unknown');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** An admin gives a placeholder an email, which invites that person to take over its history. */
export async function invitePlaceholder(db: Db, memberId: string, email: string): Promise<DbResult<FamilyMember>> {
  const value = normalizeEmail(email);
  if (!value) return fail('invalid');
  const result = await updateMember(db, memberId, ['placeholder'], { invited_email: value, status: 'invited' });
  return !result.ok && result.error === 'already_in_family' ? fail('duplicate') : result;
}

/** An admin removes a member's access. Their values stay. */
export function revokeMember(db: Db, memberId: string): Promise<DbResult<FamilyMember>> {
  return updateMember(db, memberId, ['active', 'invited'], { status: 'revoked' });
}

/** An admin restores a removed or declined member. It goes back to invited, so the person accepts again. */
export function restoreMember(db: Db, memberId: string): Promise<DbResult<FamilyMember>> {
  return updateMember(db, memberId, ['revoked', 'declined'], { status: 'invited' });
}

/** An admin changes a member's level. The database keeps at least one admin. */
export function setMemberLevel(db: Db, memberId: string, level: MemberLevel): Promise<DbResult<FamilyMember>> {
  return updateMember(db, memberId, ['active', 'invited', 'declined', 'revoked'], { level });
}

/**
 * The caller leaves their family. Their row becomes a placeholder, so their
 * history stays with the family. It works only on the caller's own active
 * row, found from their own user id, never from an id passed in.
 *
 * No representation is asked for: once the row is a placeholder the caller
 * can no longer read it. Success is checked by reading the membership again.
 */
export async function leaveFamily(db: Db, userId: string): Promise<DbResult<void>> {
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return fail('not_found');
  try {
    const { error } = await db
      .from('family_members')
      .update({ status: 'placeholder', user_id: null, invited_email: null })
      .eq('id', mine.value.memberId)
      .eq('user_id', userId)
      .eq('status', 'active');
    if (error) return fail(toErrorCode(error));
  } catch (error) {
    return fail(toErrorCode(error));
  }
  const after = await getMyMembership(db, userId);
  if (!after.ok) return after;
  return after.value ? fail('not_allowed') : ok(undefined);
}

/**
 * An admin with an empty membership takes over a placeholder's history for
 * themselves (RPC claim_placeholder). Returns the placeholder's id, which is
 * now the caller's own membership.
 */
export async function claimPlaceholder(db: Db, placeholderId: string): Promise<DbResult<string>> {
  try {
    const { data, error } = await db.rpc('claim_placeholder', { p_placeholder: placeholderId });
    if (error) return fail(toErrorCode(error));
    return typeof data === 'string' ? ok(data) : fail('unknown');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}
