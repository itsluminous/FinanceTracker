'use client';

import { useCallback, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AppLockProvider } from '@/components/app-lock/app-lock-provider';
import { useSession } from '@/components/auth-handler';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { VaultProvider } from '@/components/vault/vault-provider';
import { verifyAccountPassword } from '@/lib/db/client';
import { ROUTES } from '@/lib/landing';
import { replaceWithFullLoad } from '@/lib/native/full-load';
import { signOutEverywhere } from '@/lib/sign-out';

/**
 * The app lock around the vault, for the signed-in user. They are separate:
 * passing the app lock never unlocks the vault, and unlocking the vault never
 * opens the app lock. The vault locks when the app lock closes. A signed-out
 * page (sign in) is never locked.
 */
export function SecureProviders({ children }: { children: ReactNode }) {
  const { db, user } = useSession();
  const router = useRouter();
  const { hideBalances } = useBalanceVisibility();
  const email = user?.email ?? null;

  // From the lock screen. A failed sign-out throws, so the lock screen says so and stays.
  const signOut = useCallback(async () => {
    if (!db) throw new Error('no client');
    hideBalances();
    const result = await signOutEverywhere(db);
    if (result === 'failed') throw new Error('sign-out failed');
    if (result === 'local') {
      replaceWithFullLoad(ROUTES.signIn);
      return;
    }
    router.replace(ROUTES.signIn);
  }, [db, hideBalances, router]);

  const verifyPassword = useCallback(
    async (password: string) => (email ? verifyAccountPassword(email, password) : false),
    [email],
  );

  return (
    <AppLockProvider userId={user?.id ?? null} onSignOut={signOut} verifyPassword={verifyPassword}>
      <VaultProvider db={db} userId={user?.id ?? null} verifyPassword={verifyPassword}>
        {children}
      </VaultProvider>
    </AppLockProvider>
  );
}
