import type { MemberLevel } from '@/lib/database.types';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';

/** The signed-in user's own active membership. */
export interface Membership {
  memberId: string;
  familyId: string;
  familyName: string;
  displayName: string;
  level: MemberLevel;
}

interface MembershipRow {
  id: string;
  family_id: string;
  display_name: string;
  level: MemberLevel;
  status: string;
  user_id: string | null;
  deleted_at: string | null;
  families: { name?: string } | { name?: string }[] | null;
}

const MEMBERSHIP_COLUMNS = 'id, family_id, display_name, level, status, user_id, deleted_at, families(name)';

/**
 * The caller's own active membership, or null when they are in no family.
 * RLS already limits the rows, and the filter is repeated here: an admin can
 * read every row of their family, so only the row that names this user counts.
 * One family per user (schema D2), so the first match is the only one.
 */
export async function getMyMembership(db: Db, userId: string): Promise<DbResult<Membership | null>> {
  try {
    const { data, error } = await db
      .from('family_members')
      .select(MEMBERSHIP_COLUMNS)
      .eq('user_id', userId)
      .eq('status', 'active')
      .is('deleted_at', null)
      .limit(2);
    if (error) return fail(toErrorCode(error));
    const row = ((data ?? []) as unknown as MembershipRow[]).find(
      (r) => r.user_id === userId && r.status === 'active' && r.deleted_at === null,
    );
    if (!row) return ok(null);
    const family = Array.isArray(row.families) ? row.families[0] : row.families;
    return ok({
      memberId: row.id,
      familyId: row.family_id,
      familyName: family?.name ?? '',
      displayName: row.display_name,
      level: row.level,
    });
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/**
 * Create a family with the caller as its first admin (RPC create_family).
 * Returns the new family's id. Fails with already_in_family when the caller
 * is active in a family already.
 */
export async function createFamily(db: Db, name: string, displayName: string): Promise<DbResult<string>> {
  const familyName = name.trim();
  const yourName = displayName.trim();
  if (familyName.length < 1 || familyName.length > 100) return fail('invalid');
  if (yourName.length < 1 || yourName.length > 200) return fail('invalid');
  try {
    const { data, error } = await db.rpc('create_family', { p_name: familyName, p_display_name: yourName });
    if (error) return fail(toErrorCode(error));
    if (typeof data !== 'string') return fail('unknown');
    return ok(data);
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** Rename a family. RLS lets only its admins do it. */
export async function renameFamily(db: Db, familyId: string, name: string): Promise<DbResult<void>> {
  const familyName = name.trim();
  if (familyName.length < 1 || familyName.length > 100) return fail('invalid');
  try {
    const { data, error } = await db.from('families').update({ name: familyName }).eq('id', familyId).select('id');
    if (error) return fail(toErrorCode(error));
    return data && data.length === 1 ? ok(undefined) : fail('not_allowed');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}
