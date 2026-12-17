'use client';

import { useMemo, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/components/auth-handler';
import { useVaultOptional } from '@/components/vault/vault-provider';
import type { RefreshBadge } from '@/hooks/use-refresh-controller';
import { leaveThen } from '@/lib/leave-guard';
import { PAGES } from '@/lib/routes';
import { productionRefreshDeps } from '@/lib/refresh-ui/production-deps';
import { vaultUnlocker } from '@/lib/refresh-ui/vault-resolver';
import { RefreshLauncher } from './refresh-button';
import { TypedValuesStep } from './typed-values-step';
import { useVaultUnlockGate } from './vault-unlock-gate';

/**
 * The app's one refresh, for the signed-in user only: their own logins, saved to their own member.
 * The menu row opens it. There is no person to pick. Inside the Android app it runs the providers'
 * pages. In a browser the dialog explains that refresh runs in the Android app. Then it asks for
 * the accounts the person types in, in the app and in the browser alike.
 */
export function AppRefresh({ children }: { children: (refresh: { badge: RefreshBadge; openRefresh: () => void }) => ReactNode }) {
  const { db, user } = useSession();
  const router = useRouter();
  const vault = useVaultOptional();
  const gate = useVaultUnlockGate(vault);
  const userId = user?.id ?? null;
  const deps = useMemo(
    () => (db && userId ? productionRefreshDeps({ client: db, userId, getUnlockedVault: vaultUnlocker(db, gate.unlock) }) : null),
    [db, userId, gate.unlock],
  );
  if (!deps) return <>{children({ badge: 'idle', openRefresh: () => undefined })}</>;
  return (
    <>
      <RefreshLauncher
        key={userId}
        deps={deps}
        onAddByHand={() => leaveThen(() => router.push(PAGES.myValues))}
        afterRun={db && userId ? <TypedValuesStep db={db} userId={userId} /> : null}
      >
        {children}
      </RefreshLauncher>
      {gate.dialog}
    </>
  );
}
