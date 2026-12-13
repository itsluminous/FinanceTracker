import { currentUser } from '@/lib/db/client';
import { getMyMembership } from '@/lib/db/families';
import { fetchPendingInvitations } from '@/lib/db/invitations';
import type { Db } from '@/lib/db/types';

export const ROUTES = {
  home: '/',
  signIn: '/auth/login',
  invitations: '/invitations',
  createFamily: '/family/new',
} as const;

export type LandingRoute = (typeof ROUTES)[keyof typeof ROUTES];

/** Routes that work without signing in. Everything else needs a session. */
export function isPublicRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === ROUTES.signIn) return true;
  // The dev previews exist only under next dev.
  return process.env.NODE_ENV === 'development' && (path === '/dev' || path.startsWith('/dev/'));
}

export interface LandingFacts {
  signedIn: boolean;
  /** The count when known. Null when the invitations could not be read. */
  pendingInvitations: number | null;
  /** True or false when known. Null when the membership could not be read. */
  hasFamily: boolean | null;
}

/**
 * Where a person goes after signing in:
 * signed out to sign in, else pending invitations if any, else create a
 * family if they have none, else home.
 *
 * Unknown facts never lead to creating a family. When the invitations could
 * not be read and the person may have no family, the invitations page shows
 * the error and a way to try again. When only the membership is unknown, home
 * shows its error and a way to try again.
 */
export function landingFor(facts: LandingFacts): LandingRoute {
  if (!facts.signedIn) return ROUTES.signIn;
  if (facts.pendingInvitations === null) {
    return facts.hasFamily === true ? ROUTES.home : ROUTES.invitations;
  }
  if (facts.pendingInvitations > 0) return ROUTES.invitations;
  if (facts.hasFamily === false) return ROUTES.createFamily;
  return ROUTES.home;
}

/** Read the facts for landingFor from Supabase. Any failure reads as "unknown", never as "no family". */
export async function resolveLanding(db: Db): Promise<LandingRoute> {
  let user;
  try {
    user = await currentUser(db);
  } catch {
    user = null;
  }
  if (!user) return landingFor({ signedIn: false, pendingInvitations: 0, hasFamily: null });
  const [pending, membership] = await Promise.all([
    fetchPendingInvitations(db, user.id),
    getMyMembership(db, user.id),
  ]);
  return landingFor({
    signedIn: true,
    pendingInvitations: pending.ok ? pending.value.length : null,
    hasFamily: membership.ok ? membership.value !== null : null,
  });
}

/**
 * Keys the old app kept in localStorage. Some held amounts in plain text
 * (form drafts, the chat session, the data cache), and one held the whole
 * user object for 30 days. The new app stores none of them, so they are
 * removed on start. Supabase keeps its own session under its own key.
 */
const LEGACY_KEYS = ['auth-state-cache', 'finance-assistant-session'];
const LEGACY_PREFIXES = ['financial-entry-draft-', 'pft_cache_'];
/**
 * The old app's Supabase session, under supabase-js's default key. The new
 * app keeps its session under its own key (lib/db/session-key.ts), so the old
 * tokens would otherwise stay on the device after sign out.
 */
const LEGACY_SESSION = /^sb-.+-auth-token(-code-verifier|-user)?$/;

export function clearLegacyStorage(given?: Storage): void {
  try {
    const storage = given ?? globalThis.localStorage;
    if (!storage) return;
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && (LEGACY_KEYS.includes(key) || LEGACY_PREFIXES.some((p) => key.startsWith(p)) || LEGACY_SESSION.test(key))) {
        doomed.push(key);
      }
    }
    doomed.forEach((key) => storage.removeItem(key));
  } catch {
    // Storage is blocked. There is nothing to clean then.
  }
}
