import { createClient } from '@supabase/supabase-js';
import { SESSION_STORAGE_KEY } from '@/lib/db/session-key';
import type { Database } from '@/lib/database.types';
import type { Db } from '@/lib/db/types';

/**
 * The real Supabase client for the browser. The app has no server code: every
 * read and write goes from here to Supabase with the signed-in user's token,
 * and row level security decides what that user may see and change. Only the
 * public anon key is ever used.
 *
 * `npm run dev:preview` swaps this module for lib/dev-preview/fake-browser-client.ts
 * (see next.config.ts). A build never does.
 */
export const BACKEND_KIND: 'supabase' | 'preview' = 'supabase';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** Null when the build has no Supabase address or key. */
export function createBrowserDb(): Db | null {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
      storageKey: SESSION_STORAGE_KEY,
    },
    global: { headers: { 'X-Client-Info': 'personal-finance-tracker' } },
  });
}

/**
 * True when Supabase answers. A free-tier project pauses after a quiet week,
 * and then requests hang or fail. The auth health check tells that apart
 * from a signed-out user.
 */
export async function probeBackend(timeoutMs = 8000): Promise<boolean> {
  if (!supabaseUrl || !supabaseAnonKey) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/health`, {
      headers: { apikey: supabaseAnonKey },
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** The password could not be checked (offline, rate limited, server error). Carries no detail. */
export class PasswordCheckFailed extends Error {
  constructor() {
    super('password check failed');
    this.name = 'PasswordCheckFailed';
    Object.setPrototypeOf(this, PasswordCheckFailed.prototype);
  }
}

/**
 * Checks the account password with a throwaway client that keeps no session,
 * so the app's own session is untouched. Used by the app lock when the screen
 * lock is gone, and by the vault to check the typed sign-in password. Resolves
 * false only when Supabase rejects the password. Anything else (no backend,
 * offline, rate limited, server error) throws PasswordCheckFailed. The password
 * is never stored or logged.
 */
export async function verifyAccountPassword(email: string, password: string): Promise<boolean> {
  if (!supabaseUrl || !supabaseAnonKey) throw new PasswordCheckFailed();
  try {
    const check = createClient<Database>(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'pf-app-lock-check' },
    });
    const { data, error } = await check.auth.signInWithPassword({ email, password });
    if (error) {
      // Only a rejected password is an answer. Offline, rate limited or a server error throws,
      // so callers can say they could not check rather than "wrong password".
      if (error.code === 'invalid_credentials' || (!error.code && error.status === 400)) return false;
      throw new PasswordCheckFailed();
    }
    const ok = Boolean(data?.user);
    if (ok) await check.auth.signOut({ scope: 'local' }).catch(() => undefined);
    return ok;
  } catch (e) {
    if (e instanceof PasswordCheckFailed) throw e;
    throw new PasswordCheckFailed();
  }
}
