import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';

export type Db = SupabaseClient<Database>;

/**
 * What went wrong, as a closed list. Screens turn each code into a sentence
 * from the translation file. The database's own message text is never shown
 * or logged.
 */
export type DbErrorCode =
  | 'signed_out'
  | 'already_in_family'
  | 'last_admin'
  | 'duplicate'
  | 'not_allowed'
  | 'invalid'
  | 'not_found'
  | 'network'
  | 'unknown';

export type DbResult<T> = { ok: true; value: T } | { ok: false; error: DbErrorCode };

export const ok = <T>(value: T): DbResult<T> => ({ ok: true, value });
export const fail = <T = never>(error: DbErrorCode): DbResult<T> => ({ ok: false, error });

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  name?: unknown;
}

/**
 * Map a PostgREST, auth or fetch error to a code. The SQLSTATEs come from the
 * schema's RPCs and guard triggers (supabase/DB_Setup.sql).
 */
export function toErrorCode(error: unknown): DbErrorCode {
  if (!error || typeof error !== 'object') return 'unknown';
  const { code, message, name } = error as ErrorLike;
  switch (code) {
    case '28000':
    case 'PGRST301':
    case 'PGRST302':
      return 'signed_out';
    case '23505':
      return 'already_in_family';
    case '42501':
      return 'not_allowed';
    case '23514':
      return 'last_admin';
    case '22023':
    case '22P02':
      return 'invalid';
    case 'PGRST116':
      return 'not_found';
  }
  if (name === 'TypeError' || name === 'AbortError') return 'network';
  if (typeof message === 'string' && /failed to fetch|network|load failed/i.test(message)) return 'network';
  return 'unknown';
}
