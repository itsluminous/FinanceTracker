import type { MessageKey } from '@/lib/i18n';

/**
 * Supabase Auth answers in English sentences. Map them to our own words, so
 * its text is never shown. Anything unknown gets the general message.
 */
export function authErrorKey(error: unknown): MessageKey {
  const raw = (error as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : '';
  const name = (error as { name?: unknown } | null)?.name;
  if (/invalid login credentials/i.test(message)) return 'auth.wrongPassword';
  if (/email not confirmed/i.test(message)) return 'auth.emailNotConfirmed';
  if (/already (been )?registered|already exists/i.test(message)) return 'auth.alreadyRegistered';
  if (name === 'AuthRetryableFetchError' || /failed to fetch|network/i.test(message)) return 'auth.network';
  return 'auth.unknownError';
}
