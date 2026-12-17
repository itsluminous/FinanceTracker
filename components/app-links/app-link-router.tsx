'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAppLockStatus } from '@/components/app-lock/app-lock-provider';
import { pathForRoute } from '@/lib/app-links/link-target';
import { routeForLink } from '@/lib/app-links/route-link';
import { onAppLink, takePendingAppLink } from '@/lib/native/app-links';
import { PAGES } from '@/lib/routes';

/**
 * Opens the links the Android app was opened with. A link is read for its route and date only and
 * opened like a tap inside the app, and only once the app lock is open, so the lock screen shows
 * nothing of it. Signed out, AuthHandler keeps the day for after sign-in. Balances stay hidden
 * until the eye is tapped. Off Android this does nothing.
 */
export function AppLinkRouter() {
  const router = useRouter();
  const status = useAppLockStatus();
  const locked = status === 'locked' || status === 'pending-lock';
  const [waiting, setWaiting] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const take = async () => {
      const url = await takePendingAppLink();
      if (!alive || url === null) return;
      const route = routeForLink(url);
      const path = route.kind === 'home' ? PAGES.home : pathForRoute(route);
      if (path !== null) setWaiting(path);
    };
    void take();
    const stop = onAppLink(() => void take());
    return () => {
      alive = false;
      stop();
    };
  }, []);

  useEffect(() => {
    if (waiting === null || locked) return;
    router.push(waiting);
    // The link is used once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWaiting(null);
  }, [waiting, locked, router]);

  return null;
}
