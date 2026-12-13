import type { VaultKeysRow } from '@/lib/vault';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';

/**
 * The signed-in user's vault key row (vault_keys). RLS lets only its owner
 * read or write it, family admins included. The row holds the wrapped data
 * key, never the key or the passphrase.
 */
const COLUMNS = 'user_id, kdf, iterations, salt, wrapped_dek, wrap_iv';

function isRow(value: unknown): value is VaultKeysRow {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.user_id === 'string' &&
    typeof r.kdf === 'string' &&
    typeof r.iterations === 'number' &&
    typeof r.salt === 'string' &&
    typeof r.wrapped_dek === 'string' &&
    typeof r.wrap_iv === 'string'
  );
}

/** The user's key row, or null when they have no vault yet. */
export async function getVaultKey(db: Db, userId: string): Promise<DbResult<VaultKeysRow | null>> {
  try {
    const { data, error } = await db.from('vault_keys').select(COLUMNS).eq('user_id', userId).maybeSingle();
    if (error) return fail(toErrorCode(error));
    if (data === null) return ok(null);
    return isRow(data) ? ok(data) : fail('unknown');
  } catch (e) {
    return fail(toErrorCode(e));
  }
}

/** Saves a new key row. 'duplicate' when a vault already exists (another device made one). */
export async function insertVaultKey(db: Db, row: VaultKeysRow): Promise<DbResult<VaultKeysRow>> {
  try {
    const { data, error } = await db
      .from('vault_keys')
      .insert({ user_id: row.user_id, kdf: 'pbkdf2-sha256', iterations: row.iterations, salt: row.salt, wrapped_dek: row.wrapped_dek, wrap_iv: row.wrap_iv })
      .select(COLUMNS)
      .maybeSingle();
    if (error) return fail((error as { code?: unknown }).code === '23505' ? 'duplicate' : toErrorCode(error));
    return isRow(data) ? ok(data) : fail('unknown');
  } catch (e) {
    return fail(toErrorCode(e));
  }
}

/**
 * Replaces the key row after a passphrase change, only if it still holds the
 * wrapped key the change started from. 'not_found' means another device
 * changed it meanwhile.
 */
export async function replaceVaultKey(db: Db, userId: string, previousWrappedDek: string, next: VaultKeysRow): Promise<DbResult<VaultKeysRow>> {
  try {
    const { data, error } = await db
      .from('vault_keys')
      .update({ iterations: next.iterations, salt: next.salt, wrapped_dek: next.wrapped_dek, wrap_iv: next.wrap_iv, rotated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('wrapped_dek', previousWrappedDek)
      .select(COLUMNS);
    if (error) return fail(toErrorCode(error));
    const rows = Array.isArray(data) ? data : [];
    return rows.length === 1 && isRow(rows[0]) ? ok(rows[0]) : fail('not_found');
  } catch (e) {
    return fail(toErrorCode(e));
  }
}

/**
 * A forgotten passphrase: removes every login of the user first (their
 * secrets go with them), then the key row. Safe to repeat. Values stay.
 */
export async function resetVault(db: Db, userId: string): Promise<DbResult<null>> {
  try {
    const logins = await db.from('provider_logins').delete().eq('user_id', userId);
    if (logins.error) return fail(toErrorCode(logins.error));
    const key = await db.from('vault_keys').delete().eq('user_id', userId);
    if (key.error) return fail(toErrorCode(key.error));
    return ok(null);
  } catch (e) {
    return fail(toErrorCode(e));
  }
}
