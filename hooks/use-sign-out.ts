'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/components/auth-handler';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { useToast } from '@/hooks/use-toast';
import { t } from '@/lib/i18n';
import { ROUTES } from '@/lib/landing';
import { signOutEverywhere } from '@/lib/sign-out';
import { replaceWithFullLoad } from '@/lib/native/full-load';
import { clearDeviceLogs } from '@/lib/diagnostics/store';

/** Log out from the menu. Balances are hidden first, so a shared device never shows them to the next person. */
export function useSignOut(): () => Promise<void> {
  const router = useRouter();
  const { toast } = useToast();
  const { db } = useSession();
  const { hideBalances } = useBalanceVisibility();
  return useCallback(async () => {
    if (!db) return;
    hideBalances();
    const result = await signOutEverywhere(db);
    if (result === 'failed') {
      toast({ title: t('auth.signOutFailed'), variant: 'destructive' });
      return;
    }
    // Refresh logs on this device belong to the person who signed out.
    clearDeviceLogs();
    if (result === 'local') {
      // The session is gone from storage but not from memory. A full load drops it.
      replaceWithFullLoad(ROUTES.signIn);
      return;
    }
    toast({ title: t('auth.signedOutTitle'), description: t('auth.signedOutBody') });
    router.replace(ROUTES.signIn);
  }, [db, hideBalances, router, toast]);
}
