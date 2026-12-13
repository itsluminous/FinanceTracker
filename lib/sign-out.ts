import { SESSION_STORAGE_KEY } from '@/lib/db/session-key';
import type { Db } from '@/lib/db/types';

/**
 * How a sign out ended. 'server': Supabase ended the session. 'local': the
 * server could not be reached, but this device no longer holds the session,
 * so the page must reload to drop it from memory too. 'failed': neither.
 */
export type SignOutResult = 'server' | 'local' | 'failed';

/** Remove the session supabase-js keeps on this device. True when it is gone. */
export function forgetLocalSession(storage: Storage | undefined = globalThis.localStorage): boolean {
  if (!storage) return false;
  try {
    for (const suffix of ['', '-code-verifier', '-user']) storage.removeItem(`${SESSION_STORAGE_KEY}${suffix}`);
    return storage.getItem(SESSION_STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * Sign out, and never leave a shared device signed in. supabase-js asks the
 * server even for a local sign out and keeps the session when that fails, so
 * on any failure this removes the stored session itself.
 */
export async function signOutEverywhere(
  db: Db,
  storage: Storage | undefined = globalThis.localStorage,
): Promise<SignOutResult> {
  try {
    const { error } = await db.auth.signOut();
    if (!error) return 'server';
  } catch {
    // Fall through to the device-only sign out.
  }
  return forgetLocalSession(storage) ? 'local' : 'failed';
}
