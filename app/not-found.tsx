'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LoadingScreen } from '@/components/loading-screen';
import { PAGES } from '@/lib/routes';

/**
 * A page the app does not have, for example a shared link to /reports. It opens behind sign-in
 * like any page, then goes to Home, which says the link was not a page in the app.
 */
export default function NotFound() {
  const router = useRouter();
  useEffect(() => {
    router.replace(`${PAGES.home}?${new URLSearchParams({ link: 'unknown' })}`);
  }, [router]);
  return <LoadingScreen />;
}
