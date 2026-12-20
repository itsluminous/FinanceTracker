import type { SecretRowColumns } from '@/lib/vault';
import { isSecretField, type LoginMode, type SecretField } from '@/lib/providers/registry';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';

/**
 * The signed-in user's provider logins and their encrypted fields. RLS lets
 * only the owner read or write these rows, family admins included.
 *
 * Settings never reads a ciphertext: it asks only which fields are saved. A
 * secret is decrypted only when the Android host types it into the provider's
 * page (phase 2).
 */
export interface LoginHolding {
  id: string;
  category: string;
  kind: string;
  label: string;
  ref: string | null;
}

export interface ProviderLogin {
  id: string;
  provider: string;
  label: string;
  memberId: string;
  /** How the refresh logs in (provider_logins.login_mode). Settings saves a new login at defaultLoginMode (filling where offered); a row made any other way gets the column default, user_types. */
  loginMode: LoginMode;
  savedFields: SecretField[];
  holdings: LoginHolding[];
}

interface LoginRow {
  id: string;
  provider: string;
  label: string;
  member_id: string;
  login_mode: string | null;
}

const LOGIN_MODES: readonly LoginMode[] = ['user_types', 'autofill', 'auto'];

/** A value the database never holds (its check allows only the three) reads as the safest mode. */
export function loginModeOf(raw: unknown): LoginMode {
  return LOGIN_MODES.includes(raw as LoginMode) ? (raw as LoginMode) : 'user_types';
}

export async function listProviderLogins(db: Db, userId: string): Promise<DbResult<ProviderLogin[]>> {
  try {
    const logins = await db
      .from('provider_logins')
      .select('id, provider, label, member_id, login_mode')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    if (logins.error) return fail(toErrorCode(logins.error));
    const rows = (logins.data ?? []) as LoginRow[];
    if (rows.length === 0) return ok([]);
    const ids = rows.map((r) => r.id);
    const [secrets, holdings] = await Promise.all([
      db.from('provider_login_secrets').select('login_id, field').eq('user_id', userId).in('login_id', ids),
      db.from('holdings').select('id, provider_login_id, category, kind, label, ref').in('provider_login_id', ids),
    ]);
    if (secrets.error) return fail(toErrorCode(secrets.error));
    if (holdings.error) return fail(toErrorCode(holdings.error));
    const fields = new Map<string, SecretField[]>();
    for (const s of (secrets.data ?? []) as { login_id: string; field: string }[]) {
      if (!isSecretField(s.field)) continue;
      fields.set(s.login_id, [...(fields.get(s.login_id) ?? []), s.field]);
    }
    const reads = new Map<string, LoginHolding[]>();
    for (const h of (holdings.data ?? []) as (LoginHolding & { provider_login_id: string })[]) {
      reads.set(h.provider_login_id, [
        ...(reads.get(h.provider_login_id) ?? []),
        { id: h.id, category: h.category, kind: h.kind, label: h.label, ref: h.ref },
      ]);
    }
    return ok(
      rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        label: r.label,
        memberId: r.member_id,
        loginMode: loginModeOf(r.login_mode),
        savedFields: fields.get(r.id) ?? [],
        holdings: reads.get(r.id) ?? [],
      })),
    );
  } catch (e) {
    return fail(toErrorCode(e));
  }
}

export interface NewLogin {
  /** Made on the device, because each field's ciphertext is bound to it before the write. */
  id: string;
  memberId: string;
  provider: string;
  label: string;
  /** How the refresh logs in; left out, the column default (user_types) applies. */
  loginMode?: LoginMode;
  /**
   * A cap at typing to start with: a capped login of this bank was deleted on this device inside
   * its cool-off (lib/refresh-ui/deleted-cap-hold.ts). The database restarts a 7-day cool-off.
   */
  capAtTyping?: { promptAt: number; blockedUntil: number };
  secrets: SecretRowColumns[];
}

/**
 * Saves a login and its encrypted fields. The fields go in a second write, so
 * when it fails the login is removed again and nothing half saved stays.
 */
export async function createProviderLogin(db: Db, login: NewLogin): Promise<DbResult<null>> {
  try {
    const inserted = await db
      .from('provider_logins')
      .insert({
        id: login.id,
        member_id: login.memberId,
        provider: login.provider,
        label: login.label,
        ...(login.loginMode ? { login_mode: login.loginMode } : {}),
        ...(login.capAtTyping
          ? {
              login_mode_cap: 'user_types',
              login_cap_reason: 'security_prompt',
              login_cap_set_at: new Date(login.capAtTyping.promptAt).toISOString(),
              login_cap_blocked_until: new Date(login.capAtTyping.blockedUntil).toISOString(),
            }
          : {}),
      });
    if (inserted.error) return fail(toErrorCode(inserted.error));
    const secrets = await db.from('provider_login_secrets').insert(login.secrets.map((s) => ({ ...s })));
    if (secrets.error) {
      // The delete runs as the owner and cascades to any fields that did land.
      const undone = await db.from('provider_logins').delete().eq('id', login.id);
      return fail(undone.error ? 'unknown' : toErrorCode(secrets.error));
    }
    return ok(null);
  } catch (e) {
    try {
      await db.from('provider_logins').delete().eq('id', login.id);
    } catch {
      // The login without fields stays; Settings lists it with nothing saved.
    }
    return fail(toErrorCode(e));
  }
}

/** Renames a login and replaces only the fields given. A field left out keeps its saved value. */
export async function updateProviderLogin(db: Db, id: string, label: string, secrets: SecretRowColumns[]): Promise<DbResult<null>> {
  try {
    const renamed = await db.from('provider_logins').update({ label }).eq('id', id).select('id');
    if (renamed.error) return fail(toErrorCode(renamed.error));
    if (!Array.isArray(renamed.data) || renamed.data.length !== 1) return fail('not_found');
    if (secrets.length > 0) {
      const saved = await db.from('provider_login_secrets').upsert(secrets.map((s) => ({ ...s })), { onConflict: 'login_id,field' });
      if (saved.error) return fail(toErrorCode(saved.error));
    }
    return ok(null);
  } catch (e) {
    return fail(toErrorCode(e));
  }
}

/**
 * Sets how the refresh logs in to one login: the most the engine may do. The engine still lowers
 * it to what the provider's reader allows and to any cap a security prompt set, so this never
 * raises a cap. The mode is not a secret: no vault is needed.
 */
export async function setProviderLoginMode(db: Db, id: string, mode: LoginMode): Promise<DbResult<null>> {
  if (!LOGIN_MODES.includes(mode)) return fail('unknown');
  try {
    const { data, error } = await db.from('provider_logins').update({ login_mode: mode }).eq('id', id).select('id');
    if (error) return fail(toErrorCode(error));
    if (!Array.isArray(data) || data.length !== 1) return fail('not_found');
    return ok(null);
  } catch (e) {
    return fail(toErrorCode(e));
  }
}

/** Removes a login. Its encrypted fields go with it (on delete cascade). */
export async function deleteProviderLogin(db: Db, id: string): Promise<DbResult<null>> {
  try {
    const { error } = await db.from('provider_logins').delete().eq('id', id);
    return error ? fail(toErrorCode(error)) : ok(null);
  } catch (e) {
    return fail(toErrorCode(e));
  }
}
