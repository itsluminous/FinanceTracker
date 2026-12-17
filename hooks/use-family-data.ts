'use client';

import { useCallback, useEffect, useState } from 'react';
import { onValuesChanged } from '@/lib/values-changed';
import { useRouter } from 'next/navigation';
import { useSession } from '@/components/auth-handler';
import { getMyMembership, type Membership } from '@/lib/db/families';
import { listFamilyMembers, type FamilyMember } from '@/lib/db/members';
import { familyDailyTotals } from '@/lib/db/values';
import { groupByMember, type MemberDay } from '@/lib/home-data';
import { resolveLanding, ROUTES } from '@/lib/landing';

export type FamilyData =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; membership: Membership; members: FamilyMember[]; history: Map<string, MemberDay[]> };

/**
 * The signed-in person's family: their membership, everyone in it, and every
 * saved value (family_daily_totals, all members, all dates). Someone with no
 * family is sent to their invitations or to create one.
 */
export function useFamilyData(): { data: FamilyData; reload: () => Promise<void> } {
  const router = useRouter();
  const { db, user } = useSession();
  const [data, setData] = useState<FamilyData>({ kind: 'loading' });

  const load = useCallback(async (quiet = false) => {
    if (!db || !user) return;
    // A quiet reload keeps what is on screen until the new totals are in.
    if (!quiet) setData({ kind: 'loading' });
    const membership = await getMyMembership(db, user.id);
    if (!membership.ok) {
      setData({ kind: 'error' });
      return;
    }
    if (!membership.value) {
      // No family yet: invitations or create a family. If that check fails
      // too it answers home, so show the error here instead of looping.
      const route = await resolveLanding(db);
      if (route === ROUTES.home) {
        setData({ kind: 'error' });
        return;
      }
      router.replace(route);
      return;
    }
    const familyId = membership.value.familyId;
    const [members, totals] = await Promise.all([
      listFamilyMembers(db, familyId),
      familyDailyTotals(db, familyId, null, null, null),
    ]);
    if (!members.ok || !totals.ok) {
      setData({ kind: 'error' });
      return;
    }
    setData({ kind: 'ready', membership: membership.value, members: members.value, history: groupByMember(totals.value) });
  }, [db, router, user]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Values saved elsewhere on this page (a typed balance) read the totals again.
  useEffect(() => onValuesChanged(() => void load(true)), [load]);

  return { data, reload: () => load() };
}
