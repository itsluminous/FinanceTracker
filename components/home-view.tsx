'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { CategoryBreakdown } from '@/components/category-breakdown';
import { MemberRow, TotalBlock } from '@/components/family-panel';
import { TrendCard } from '@/components/trend-card';
import { UsdRatePill } from '@/components/usd-rate-pill';
import { useSession } from '@/components/auth-handler';
import type { Membership } from '@/lib/db/families';
import type { FamilyMember } from '@/lib/db/members';
import { localToday } from '@/lib/db/dates';
import {
  categoryBreakdown,
  familyCategorySeries,
  familyTotal,
  homeMembers,
  latestTotal,
  rangeStart,
  seriesFrom,
  type MemberDay,
  type TrendRange,
} from '@/lib/home-data';
import { t } from '@/lib/i18n';
import { readUnticked, writeUnticked } from '@/lib/member-ticks';
import { PAGES } from '@/lib/routes';

interface HomeViewProps {
  membership: Membership;
  members: FamilyMember[];
  history: Map<string, MemberDay[]>;
}

/** The ready Home: the side panel with ticks, then the trend and the categories. */
export function HomeView({ membership, members, history }: HomeViewProps) {
  const { user } = useSession();
  const [range, setRange] = useState<TrendRange>('3m');
  const [unticked, setUnticked] = useState<Set<string>>(() => readUnticked(membership.familyId));
  const shown = useMemo(() => homeMembers(members, history), [members, history]);
  const ticked = useMemo(() => new Set(shown.filter((m) => !unticked.has(m.id)).map((m) => m.id)), [shown, unticked]);
  const total = familyTotal(history, ticked);
  const series = useMemo(() => familyCategorySeries(history, ticked), [history, ticked]);
  const points = useMemo(() => seriesFrom(series, rangeStart(range, localToday()), localToday()), [series, range]);
  const shares = useMemo(() => categoryBreakdown(history, ticked), [history, ticked]);
  const noValues = history.size === 0;

  const setTick = (memberId: string, on: boolean) => {
    const next = new Set(unticked);
    if (on) next.delete(memberId);
    else next.add(memberId);
    setUnticked(next);
    writeUnticked(membership.familyId, next);
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-6 lg:px-8 lg:py-7">
      <aside className="lg:self-start lg:rounded-lg lg:border lg:border-border lg:bg-card lg:p-5 lg:shadow-sm">
        <TotalBlock
          eyebrow={membership.familyName || t('home.familyTotal')}
          totalPaise={total}
          points={points}
          range={range}
        />
        <UsdRatePill />
        <section
          className="mt-5 rounded-lg border border-border bg-card px-4 pb-2 shadow-sm lg:mt-6 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
          aria-labelledby="members-title"
        >
          <div className="flex items-center justify-between pb-1 pt-3 lg:pt-0">
            <h2 id="members-title" className="font-bold">
              {t('home.membersHeading')}
            </h2>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {t('home.included', { count: String(ticked.size), total: String(shown.length) })}
            </span>
          </div>
          <ul>
            {shown.map((member) => (
              <MemberRow
                key={member.id}
                member={member}
                totalPaise={latestTotal(history, member.id)}
                familyPaise={total}
                isYou={member.id === membership.memberId || (user !== null && member.userId === user.id)}
                ticked={ticked.has(member.id)}
                onTick={(on) => setTick(member.id, on)}
              />
            ))}
          </ul>
          <div className="border-t border-border pt-2 lg:mt-2">
            <Button asChild variant="ghost" className="-ml-2 px-2 font-semibold text-brand hover:text-brand">
              <Link href={PAGES.myValues}>{t('home.editMine')}</Link>
            </Button>
          </div>
        </section>
      </aside>
      <div className="mt-4 flex min-w-0 flex-col gap-4 lg:mt-0 lg:gap-6">
        {noValues ? (
          <section className="rounded-lg border border-border bg-card p-6 text-center shadow-sm">
            <h2 className="text-lg font-semibold">{t('home.emptyTitle')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t('home.emptyBody')}</p>
            <Button asChild className="mt-4 bg-brand text-brand-foreground hover:bg-brand/90">
              <Link href={PAGES.myValues}>{t('home.addValues')}</Link>
            </Button>
          </section>
        ) : ticked.size === 0 ? (
          <section className="rounded-lg border border-border bg-card p-6 text-center shadow-sm">
            <p className="text-sm text-muted-foreground">{t('home.noneTicked')}</p>
          </section>
        ) : (
          <>
            <TrendCard points={points} range={range} onRangeChange={setRange} subject={t('home.familyTotal')} />
            <CategoryBreakdown shares={shares} />
          </>
        )}
      </div>
    </main>
  );
}
