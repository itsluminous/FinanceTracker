import { SESSION_STORAGE_KEY } from '@/lib/db/session-key';
import type { Db } from '@/lib/db/types';
import { withTimeout } from '@/lib/db/client';

/** A stalled connection must not keep a shared device signed in. */
const SIGN_OUT_TIMEOUT_MS = 8000;

/**
 * How a sign out ended. 'server': Supabase ended the session. 'local': the
 * server could not be reached, but this device no longer holds the session,
 * so the page must reload to drop it from memory too. 'failed': neither.
 */
export type SignOutResult = 'server' | 'local' | 'failed';

/** Remove the session supabase-js keeps on this device. True when it is gone. */
export function forgetLocalSession(given?: Storage): boolean {
  try {
    const storage = given ?? globalThis.localStorage;
    if (!storage) return false;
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
  storage?: Storage,
): Promise<SignOutResult> {
  try {
    const { error } = await withTimeout(db.auth.signOut(), SIGN_OUT_TIMEOUT_MS);
    if (!error) return 'server';
  } catch {
    // Fall through to the device-only sign out.
  }
  return forgetLocalSession(storage) ? 'local' : 'failed';
}
