'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSession } from '@/components/auth-handler';
import { LoadingScreen } from '@/components/loading-screen';
import { ThemeToggle } from '@/components/theme-toggle';
import { useToast } from '@/hooks/use-toast';
import { getMyMembership, type Membership } from '@/lib/db/families';
import { listFamilyMembers, type FamilyMember } from '@/lib/db/members';
import { t, type MessageKey } from '@/lib/i18n';
import { resolveLanding, ROUTES } from '@/lib/landing';
import { useDocumentTitle } from '@/lib/use-document-title';
import { signOutEverywhere } from '@/lib/sign-out';
import { replaceWithFullLoad } from '@/lib/native/full-load';

type HomeState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; membership: Membership; members: FamilyMember[] };

/**
 * A plain placeholder home. The screens task replaces it with the real home
 * page. It shows the family and its members, and nothing that holds an amount.
 */
export default function Home() {
  const router = useRouter();
  const { toast } = useToast();
  const { db, user } = useSession();
  const [state, setState] = useState<HomeState>({ kind: 'loading' });
  useDocumentTitle(state.kind === 'ready' ? t('home.title', { family: state.membership.familyName }) : null);

  const load = useCallback(async () => {
    if (!db || !user) return;
    setState({ kind: 'loading' });
    const membership = await getMyMembership(db, user.id);
    if (!membership.ok) {
      setState({ kind: 'error' });
      return;
    }
    if (!membership.value) {
      // No family yet: invitations or create a family. If that check fails
      // too it answers home, so show the error here instead of waiting.
      const route = await resolveLanding(db);
      if (route === ROUTES.home) {
        setState({ kind: 'error' });
        return;
      }
      router.replace(route);
      return;
    }
    const members = await listFamilyMembers(db, membership.value.familyId);
    setState(
      members.ok ? { kind: 'ready', membership: membership.value, members: members.value } : { kind: 'error' },
    );
  }, [db, router, user]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const signOut = async () => {
    if (!db) return;
    const result = await signOutEverywhere(db);
    if (result === 'failed') {
      toast({ title: t('auth.signOutFailed'), variant: 'destructive' });
      return;
    }
    if (result === 'local') {
      // The session is gone from storage but not from memory. A full load drops it.
      replaceWithFullLoad(ROUTES.signIn);
      return;
    }
    toast({ title: t('auth.signedOutTitle'), description: t('auth.signedOutBody') });
    router.replace(ROUTES.signIn);
  };

  if (!db || !user || state.kind === 'loading') return <LoadingScreen />;

  return (
    <div className="min-h-screen bg-background">
      <header className="mx-auto flex max-w-3xl items-center justify-end gap-2 px-4 py-4">
        <ThemeToggle />
        <Button variant="outline" onClick={signOut}>
          {t('common.signOut')}
        </Button>
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-12">
        {state.kind === 'error' ? (
          <Card>
            <CardContent className="space-y-4 pt-6">
              <p role="alert">{t('home.loadFailed')}</p>
              <Button onClick={() => void load()}>{t('common.tryAgain')}</Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>
                <h1 className="text-2xl">{t('home.title', { family: state.membership.familyName })}</h1>
              </CardTitle>
              <CardDescription>{t('home.signedInAs', { email: user.email ?? '' })}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">{t('home.placeholder')}</p>
              <h2 className="font-medium">{t('home.members')}</h2>
              <ul className="divide-y divide-border rounded-md border border-border">
                {state.members.map((member) => (
                  <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span>
                      {member.displayName}
                      {member.id === state.membership.memberId && (
                        <span className="ml-1 text-muted-foreground">{t('home.you')}</span>
                      )}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t('member.levelAndStatus', {
                        level: t(`member.level.${member.level}` as MessageKey),
                        status: t(`member.status.${member.status}` as MessageKey),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
