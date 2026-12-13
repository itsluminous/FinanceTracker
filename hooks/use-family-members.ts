'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/components/auth-handler';
import { getMyMembership, type Membership } from '@/lib/db/families';
import { listFamilyMembers, type FamilyMember } from '@/lib/db/members';
import { resolveLanding, ROUTES } from '@/lib/landing';

export type FamilyMembers =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; membership: Membership; members: FamilyMember[] };

/**
 * The signed-in person's membership and everyone in their family, without
 * any amounts. Settings uses it. refresh() reads again without the loading
 * state, so the page does not flash after an action.
 */
export function useFamilyMembers(): { data: FamilyMembers; reload: () => Promise<void>; refresh: () => Promise<boolean> } {
  const router = useRouter();
  const { db, user } = useSession();
  const [data, setData] = useState<FamilyMembers>({ kind: 'loading' });

  const read = useCallback(async (): Promise<FamilyMembers | null> => {
    if (!db || !user) return null;
    const membership = await getMyMembership(db, user.id);
    if (!membership.ok) return { kind: 'error' };
    if (!membership.value) {
      const route = await resolveLanding(db);
      if (route === ROUTES.home) return { kind: 'error' };
      router.replace(route);
      return null;
    }
    const members = await listFamilyMembers(db, membership.value.familyId);
    return members.ok ? { kind: 'ready', membership: membership.value, members: members.value } : { kind: 'error' };
  }, [db, router, user]);

  const reload = useCallback(async () => {
    setData({ kind: 'loading' });
    const next = await read();
    if (next) setData(next);
  }, [read]);

  const refresh = useCallback(async () => {
    const next = await read();
    if (!next || next.kind !== 'ready') return false;
    setData(next);
    return true;
  }, [read]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  return { data, reload, refresh };
}
