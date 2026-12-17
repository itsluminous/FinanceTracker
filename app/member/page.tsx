'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppHeader } from '@/components/app-header';
import { useSession } from '@/components/auth-handler';
import { CategoryBreakdown } from '@/components/category-breakdown';
import { Avatar, TotalBlock } from '@/components/family-panel';
import { LoadingScreen } from '@/components/loading-screen';
import { PageState } from '@/components/page-state';
import { TrendCard } from '@/components/trend-card';
import { useFamilyData } from '@/hooks/use-family-data';
import { localToday } from '@/lib/db/dates';
import { categoryBreakdown, familyCategorySeries, latestTotal, rangeStart, seriesFrom, type TrendRange } from '@/lib/home-data';
import { t } from '@/lib/i18n';
import { PAGES } from '@/lib/routes';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Member detail: one person's total, trend and categories. Read only, unless it is the signed-in person. */
export default function MemberPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <MemberDetail />
    </Suspense>
  );
}

function MemberDetail() {
  const memberId = useSearchParams().get('id') ?? '';
  const { user } = useSession();
  const { data, reload } = useFamilyData();
  const [range, setRange] = useState<TrendRange>('3m');
  const member = data.kind === 'ready' ? data.members.find((m) => m.id === memberId) ?? null : null;
  const history = data.kind === 'ready' ? data.history : null;
  const ids = useMemo(() => new Set(member ? [member.id] : []), [member]);
  const series = useMemo(() => (history ? familyCategorySeries(history, ids) : []), [history, ids]);
  const points = useMemo(() => seriesFrom(series, rangeStart(range, localToday()), localToday()), [series, range]);
  const shares = useMemo(() => (history ? categoryBreakdown(history, ids) : []), [history, ids]);
  useDocumentTitle(member ? member.displayName : null);

  const back = { href: PAGES.home, label: t('common.back') };

  if (data.kind !== 'ready') {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader back={back} />
        <PageState state={data.kind} loadingText={t('member.loading')} errorText={t('home.loadFailed')} onRetry={reload} />
      </div>
    );
  }

  if (!member || !history) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader back={back} />
        <main className="mx-auto max-w-xl px-4 py-10">
          <section className="space-y-4 rounded-lg border border-border bg-card p-6 shadow-sm">
            <h1 className="text-lg font-semibold">{t('member.notFound')}</h1>
            <Button asChild variant="outline">
              <Link href={PAGES.home}>{t('member.backHome')}</Link>
            </Button>
          </section>
        </main>
      </div>
    );
  }

  const isMine = user !== null && member.userId === user.id && member.status === 'active';
  const hasValues = (history.get(member.id)?.length ?? 0) > 0;

  return (
    <div className="min-h-screen bg-background">
      <AppHeader back={back} />
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-6 lg:px-8 lg:py-7">
        <aside className="rounded-lg border border-border bg-card p-5 shadow-sm lg:self-start">
          <div className="mb-4 flex items-center gap-3">
            <Avatar name={member.displayName} size="md" />
            <span className="font-semibold">
              {member.displayName}
              {isMine && <span className="ml-1 font-normal text-muted-foreground">{t('home.you')}</span>}
            </span>
          </div>
          <TotalBlock eyebrow={t('member.total', { name: member.displayName })} totalPaise={latestTotal(history, member.id)} points={points} range={range} />
          <div className="mt-5 border-t border-border pt-4">
            {isMine ? (
              <Button asChild className="w-full bg-brand text-brand-foreground hover:bg-brand/90">
                <Link href={PAGES.myValues}>{t('home.editMine')}</Link>
              </Button>
            ) : (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {t('member.readOnly', { name: member.displayName })}
              </p>
            )}
          </div>
        </aside>
        <div className="mt-4 flex min-w-0 flex-col gap-4 lg:mt-0 lg:gap-6">
          {hasValues ? (
            <>
              <TrendCard
                points={points}
                range={range}
                onRangeChange={setRange}
                subject={t('member.total', { name: member.displayName })}
              />
              <CategoryBreakdown shares={shares} />
            </>
          ) : (
            <section className="rounded-lg border border-border bg-card p-6 text-center shadow-sm">
              <p className="text-sm text-muted-foreground">{t('member.noValues', { name: member.displayName })}</p>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
