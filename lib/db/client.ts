import { createBrowserDb, probeBackend, verifyAccountPassword } from '@/lib/db/browser-client';
import type { Db } from '@/lib/db/types';

let instance: Db | null | undefined;

/** The one Supabase client of this tab, or null when the build has no Supabase settings. */
export function getDb(): Db | null {
  if (instance === undefined) {
    instance = typeof window === 'undefined' ? null : createBrowserDb();
  }
  return instance;
}

export { probeBackend, verifyAccountPassword };

export interface SignedInUser {
  id: string;
  email: string | null;
}

/** The signed-in user as Supabase Auth confirms it (getUser checks the token with the server). */
export async function currentUser(db: Db): Promise<SignedInUser | null> {
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

/** Reject when a promise does not settle in time, so a paused project never leaves a spinner forever. */
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
