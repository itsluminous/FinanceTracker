/**
 * Where supabase-js keeps the session in localStorage. Named, not the default
 * sb-<project>-auth-token, so a sign out that cannot reach the server can
 * still forget the session on this device (lib/sign-out.ts).
 */
export const SESSION_STORAGE_KEY = 'pf-auth';
