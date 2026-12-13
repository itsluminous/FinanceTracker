'use client';

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { currentUser, getDb, probeBackend, withTimeout, type SignedInUser } from '@/lib/db/client';
import type { Db } from '@/lib/db/types';
import { clearLegacyStorage, isPublicRoute, ROUTES } from '@/lib/landing';
import { DatabaseUnavailable } from '@/components/database-unavailable';
import { LoadingScreen } from '@/components/loading-screen';

/** How long to wait for the session check. A paused Supabase project can hang for 30 seconds or more. */
const AUTH_CHECK_TIMEOUT_MS = 10000;

interface SessionValue {
  db: Db | null;
  /** The signed-in user. Always set on a protected page once it renders. */
  user: SignedInUser | null;
}

const SessionContext = createContext<SessionValue>({ db: null, user: null });

export function useSession(): SessionValue {
  return useContext(SessionContext);
}

type CheckState = 'checking' | 'ready' | 'unavailable';

const noSubscribe = () => () => {};

/**
 * False while the static export is prerendered and during hydration, true in
 * the browser after that. The prerender has no Supabase client, so without
 * this every exported page would hold the "not set up" screen until the
 * script ran, and the first browser render would not match it.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

/**
 * Guards every page but sign in and the dev previews. A protected page renders
 * only after Supabase confirms the session. Nothing about the user is cached
 * on the device: Supabase keeps its own session, and that is all sign-in needs.
 */
export function AuthHandler({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isPublic = isPublicRoute(pathname);
  const [db] = useState<Db | null>(() => getDb());
  const [user, setUser] = useState<SignedInUser | null>(null);
  const [state, setState] = useState<CheckState>('checking');
  const verifiedUserId = useRef<string | null>(null);
  const hydrated = useHydrated();

  useEffect(() => {
    clearLegacyStorage();
  }, []);

  useEffect(() => {
    // Nothing to check on a public page, without Supabase settings, or once
    // this tab has confirmed the session (the auth listener drops it).
    if (isPublic || !db || verifiedUserId.current) return;
    let cancelled = false;
    const unreachableOrSignIn = async () => {
      const reachable = await probeBackend();
      if (cancelled) return;
      if (!reachable) {
        setState('unavailable');
        return;
      }
      router.replace(ROUTES.signIn);
    };
    (async () => {
      try {
        const signedIn = await withTimeout(currentUser(db), AUTH_CHECK_TIMEOUT_MS);
        if (cancelled) return;
        if (!signedIn) {
          await unreachableOrSignIn();
          return;
        }
        verifiedUserId.current = signedIn.id;
        setUser(signedIn);
        setState('ready');
      } catch {
        if (!cancelled) await unreachableOrSignIn();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [db, isPublic, pathname, router]);

  useEffect(() => {
    if (!db) return;
    const { data } = db.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      if (event === 'SIGNED_OUT' || !session) {
        verifiedUserId.current = null;
        setUser(null);
        if (!isPublicRoute(window.location.pathname)) router.replace(ROUTES.signIn);
        return;
      }
      if (verifiedUserId.current && verifiedUserId.current !== session.user.id) {
        // Another account signed in from another tab. Check it again from scratch.
        verifiedUserId.current = null;
        setUser(null);
        router.replace(ROUTES.signIn);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [db, router]);

  const value: SessionValue = { db, user: isPublic ? null : user };

  if (!isPublic) {
    if (!hydrated) return <LoadingScreen />;
    if (!db) return <DatabaseUnavailable reason="unconfigured" />;
    if (state === 'unavailable') return <DatabaseUnavailable />;
    if (state === 'checking' || !user) return <LoadingScreen />;
  }

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
