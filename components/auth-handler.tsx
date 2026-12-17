'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { currentUser, getDb, probeBackend, withTimeout, type SignedInUser } from '@/lib/db/client';
import type { Db } from '@/lib/db/types';
import { clearLegacyStorage, isPublicRoute, ROUTES } from '@/lib/landing';
import { DatabaseUnavailable } from '@/components/database-unavailable';
import { LoadingScreen } from '@/components/loading-screen';
import { useHydrated } from '@/lib/use-hydrated';
import { SESSION_STORAGE_KEY } from '@/lib/db/session-key';
import { takeFullLoadTarget } from '@/lib/native/full-load';
import { rememberLinkTarget } from '@/lib/app-links/link-target';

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
    // A full load inside the Android app always lands on / (lib/native/full-load.ts). Go on to the
    // page it asked for first. An offline sign out then reaches Sign in at once, without a server
    // check that would flash the database note first.
    const asked = takeFullLoadTarget();
    if (asked && asked !== pathname) {
      router.replace(asked);
      return;
    }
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
      // A shared day link opened while signed out opens after sign-in. Only its checked route and
      // date are kept (lib/app-links/link-target.ts).
      rememberLinkTarget(window.location.pathname, window.location.search);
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
    // A sign out in another tab that could not reach the server removes the
    // stored session without telling supabase-js here. Follow it.
    const onStorage = (event: StorageEvent) => {
      // key null means another tab cleared all storage.
      const removed = event.key === null || (event.key === SESSION_STORAGE_KEY && event.newValue === null);
      if (!removed) return;
      verifiedUserId.current = null;
      setUser(null);
      if (!isPublicRoute(window.location.pathname)) router.replace(ROUTES.signIn);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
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
