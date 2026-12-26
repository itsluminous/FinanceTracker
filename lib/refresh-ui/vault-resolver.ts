import { loginModeOf } from '@/lib/db/provider-logins';
import { getLoginSecretField } from '@/lib/db/refresh';
import type { Db as SupabaseClient } from '@/lib/db/types';
import { isSecretField } from '@/lib/providers/registry';
import { isSecretRef, SecretUnavailableError, type SecretRef } from '@/lib/refresh';
import { abortError } from '@/lib/refresh/clock';
import { fromSecretRow, VaultError, type UnlockedVault } from '@/lib/vault';
import type { GetUnlockedVault, RunSecrets } from './deps';

/** What the refresh needs from the app's vault: the existing unlock prompt (VaultContextValue has it). */
export interface VaultUnlock {
  /** Resolves with the unlocked vault, showing the unlock (or setup) prompt when it is locked; rejects when closed. */
  requestUnlock(): Promise<UnlockedVault>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/**
 * The credential resolver for one refresh run. Only a host's fill calls
 * resolve(), at the moment it types into the provider's page. Each call reads one
 * provider_login_secrets row (ciphertext only, under RLS), decrypts it with
 * the unlocked vault and returns it; nothing is kept here, so the plain value
 * lives only until the host has filled it. It never logs, and its errors are
 * fixed text (SecretUnavailableError) that carry no value or cause.
 *
 * - The vault locked (by the user, auto-lock or a sign-out): vault_locked.
 *   Locking is final for this resolver, so no later fill of the run happens.
 * - A login that is missing, or a row that is damaged, changed, of another key
 *   version or bound (by the AAD) to another user, row or field:
 *   credentials_unreadable. No other row or value is ever tried instead.
 * - A login with no saved row for the field (saved before its provider's form
 *   asked for it): credentials_missing. Nothing is decrypted.
 * - A login whose saved mode is user_types, or which is capped at user_types
 *   after a security prompt, is never decrypted: the app types nothing for it.
 * - A failed read is a plain error (the engine records host_error).
 */
export function vaultCredentialResolver(client: SupabaseClient, vault: UnlockedVault): RunSecrets {
  return {
    isLocked: () => vault.isLocked(),
    async resolve(ref: SecretRef, signal?: AbortSignal): Promise<string> {
      if (!isSecretRef(ref) || !isSecretField(ref.field) || !UUID_RE.test(ref.loginId)) {
        throw new SecretUnavailableError('credentials_unreadable');
      }
      checkAbort(signal);
      if (vault.isLocked()) throw new SecretUnavailableError('vault_locked');
      const loginId = ref.loginId.toLowerCase();
      // Saved as typing, or capped at typing after a security prompt: nothing is decrypted. A cap
      // only this device's cache holds (not yet in the database) is not seen here; the engine,
      // which reads the same store as the cap's writer, is the first check.
      const mode = await client.from('provider_logins').select('login_mode, login_mode_cap').eq('id', loginId).maybeSingle();
      if (mode.error) throw new Error('The login could not be read');
      if (!mode.data) throw new SecretUnavailableError('credentials_unreadable');
      // Fails closed: a mode or cap outside the values the database allows reads as typing too.
      const m = mode.data as { login_mode: unknown; login_mode_cap: unknown };
      const capOk = m.login_mode_cap === null || m.login_mode_cap === 'autofill' || m.login_mode_cap === 'auto';
      if (loginModeOf(m.login_mode) === 'user_types' || !capOk) throw new Error('This login is typed by the person; the app fills nothing');
      const row = await getLoginSecretField(client, loginId, ref.field);
      checkAbort(signal);
      if (!row) throw new SecretUnavailableError('credentials_missing');
      if (vault.isLocked()) throw new SecretUnavailableError('vault_locked');
      let plain: string | null = null;
      try {
        // The AAD binds the ciphertext to this user, this login and this field: a row moved from
        // anywhere else, or written under another key version (another device's key), fails here.
        plain = await vault.decryptField(loginId, ref.field, fromSecretRow(row));
      } catch (e) {
        if (e instanceof VaultError && e.code === 'locked') throw new SecretUnavailableError('vault_locked');
        throw new SecretUnavailableError('credentials_unreadable');
      }
      if (signal?.aborted || vault.isLocked()) {
        plain = null;
        if (signal?.aborted) throw abortError();
        throw new SecretUnavailableError('vault_locked');
      }
      return plain;
    },
  };
}

/** A run with no login the app fills (every one is user_types): nothing is unlocked and nothing can be decrypted. */
export const noCredentials: RunSecrets = {
  isLocked: () => false,
  async resolve() {
    throw new SecretUnavailableError('vault_locked');
  },
};

/**
 * getUnlockedVault for production: asks for the vault through the app's
 * existing unlock prompt (passphrase, or the device unlock where the platform
 * provides one), then returns the per-run resolver. Null when the prompt was
 * closed or the vault could not be unlocked: the run does not start.
 */
export function vaultUnlocker(client: SupabaseClient, unlock: VaultUnlock): GetUnlockedVault {
  return async () => {
    let vault: UnlockedVault;
    try {
      vault = await unlock.requestUnlock();
    } catch {
      return null;
    }
    if (!vault || vault.isLocked()) return null;
    return vaultCredentialResolver(client, vault);
  };
}
