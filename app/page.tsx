'use client';

import { AppHeader } from '@/components/app-header';
import { LinkNote } from '@/components/app-links/link-note';
import { HomeView } from '@/components/home-view';
import { PageState } from '@/components/page-state';
import { useFamilyData } from '@/hooks/use-family-data';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/**
 * Home, Look 2 Side panel. On a desktop a 340 px panel holds the family total
 * and the members, each with a tick box, their amount and their share. The
 * trend and the categories fill the right. On a phone the panel is a card
 * above the chart.
 */
export default function Home() {
  const { data, reload } = useFamilyData();
  useDocumentTitle(data.kind === 'ready' ? data.membership.familyName || t('home.familyTotal') : null);

  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <LinkNote />
      {data.kind === 'ready' ? (
        <HomeView key={data.membership.familyId} membership={data.membership} members={data.members} history={data.history} />
      ) : (
        <PageState state={data.kind} loadingText={t('home.loading')} errorText={t('home.loadFailed')} onRetry={reload} />
      )}
    </div>
  );
}

