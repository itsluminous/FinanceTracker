'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSession } from '@/components/auth-handler';
import { LoadingScreen } from '@/components/loading-screen';
import { useToast } from '@/hooks/use-toast';
import { getMyMembership } from '@/lib/db/families';
import {
  acceptInvitation,
  declineInvitation,
  fetchPendingInvitations,
  type PendingInvitation,
} from '@/lib/db/invitations';
import { t, type MessageKey } from '@/lib/i18n';
import { ROUTES } from '@/lib/landing';
import { useDocumentTitle } from '@/lib/use-document-title';

export default function InvitationsPage() {
  const router = useRouter();
  const { db, user } = useSession();
  const { toast } = useToast();
  // Null while loading. 'failed' when the read failed: then nothing here offers a new family.
  const [invitations, setInvitations] = useState<PendingInvitation[] | 'failed' | null>(null);
  const [hasFamily, setHasFamily] = useState<boolean | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ key: MessageKey; family: string; error: boolean } | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const [retrying, setRetrying] = useState(false);
  // Counts failed retries. A new key replaces the alert node, so each failure is announced once.
  const [failedLoads, setFailedLoads] = useState(0);
  useDocumentTitle(t('invitations.title'));

  const load = useCallback(async () => {
    if (!db || !user) return;
    const [pending, membership] = await Promise.all([
      fetchPendingInvitations(db, user.id),
      getMyMembership(db, user.id),
    ]);
    setInvitations(pending.ok ? pending.value : 'failed');
    setHasFamily(membership.ok ? membership.value !== null : null);
    return pending.ok;
  }, [db, user]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!db || !user || invitations === null) return <LoadingScreen />;

  const familyLabel = (invite: PendingInvitation) => invite.familyName || t('invitations.unnamedFamily');

  const onAccept = async (invite: PendingInvitation) => {
    if (busyId !== null) return;
    setBusyId(invite.id);
    setMessage(null);
    const result = await acceptInvitation(db, invite.id, user.id);
    setBusyId(null);
    if (result.ok) {
      toast({ title: t('invitations.accepted', { family: familyLabel(invite) }) });
      router.replace(ROUTES.home);
      return;
    }
    const key: MessageKey = result.error === 'already_in_family' ? 'invitations.alreadyInFamily' : 'invitations.acceptFailed';
    setMessage({ key, family: familyLabel(invite), error: true });
    messageRef.current?.focus();
  };

  const onDecline = async (invite: PendingInvitation) => {
    if (busyId !== null) return;
    setBusyId(invite.id);
    setMessage(null);
    const result = await declineInvitation(db, invite.id, user.id);
    setBusyId(null);
    if (!result.ok) {
      setMessage({ key: 'invitations.declineFailed', family: familyLabel(invite), error: true });
      messageRef.current?.focus();
      return;
    }
    setMessage({ key: 'invitations.declined', family: familyLabel(invite), error: false });
    await load();
    // The declined card is gone. Keep focus on the message, not the page body.
    messageRef.current?.focus();
  };

  // Where "Skip" and "Start your own family" go. Unknown membership goes home,
  // which shows its own error rather than offering a second family.
  const nextRoute = hasFamily === false && invitations !== 'failed' ? ROUTES.createFamily : ROUTES.home;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            <h1>{t('invitations.title')}</h1>
          </CardTitle>
          <CardDescription>{t('invitations.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div aria-live="polite" ref={messageRef} tabIndex={-1} className="outline-none">
            {message && (
              <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-destructive-text' : 'text-sm'}>
                {t(message.key, { family: message.family })}
              </p>
            )}
          </div>

          {invitations === 'failed' ? (
            <div className="space-y-3">
              <p key={failedLoads} role="alert" className="text-sm text-destructive-text">
                {t('invitations.loadFailed')}
              </p>
              <Button
                aria-disabled={retrying || undefined}
                onClick={async () => {
                  if (retrying) return;
                  // Keep this card on screen while retrying, so focus stays put.
                  setRetrying(true);
                  // Clear the old message, so a repeated failure is announced again.
                  setMessage(null);
                  const loaded = await load();
                  setRetrying(false);
                  if (loaded) {
                    // The list replaced this card. Say so and keep focus on the page.
                    setMessage({ key: 'invitations.loaded', family: '', error: false });
                    messageRef.current?.focus();
                  } else {
                    // Still failing: say it again, and keep focus on Try again.
                    setFailedLoads((n) => n + 1);
                  }
                }}
              >
                {retrying ? t('common.retrying') : t('common.tryAgain')}
              </Button>
            </div>
          ) : invitations.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('invitations.none')}</p>
          ) : (
            <ul className="space-y-3">
              {invitations.map((invite) => {
                const family = familyLabel(invite);
                const busy = busyId === invite.id;
                return (
                  <li key={invite.id} className="rounded-md border border-border p-4">
                    <h2 className="font-medium">{family}</h2>
                    <p className="text-sm text-muted-foreground">{t('invitations.asName', { name: invite.displayName })}</p>
                    <div className="mt-3 flex gap-2">
                      <Button
                        onClick={() => onAccept(invite)}
                        aria-disabled={busyId !== null || undefined}
                        aria-label={t('invitations.acceptLabel', { family })}
                      >
                        {busy ? t('auth.working') : t('invitations.accept')}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => onDecline(invite)}
                        aria-disabled={busyId !== null || undefined}
                        aria-label={t('invitations.declineLabel', { family })}
                      >
                        {t('invitations.decline')}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-col gap-2 pt-2">
            {hasFamily === false && invitations !== 'failed' ? (
              <Button variant="ghost" onClick={() => router.push(ROUTES.createFamily)}>
                {t('invitations.orCreate')}
              </Button>
            ) : hasFamily === true || invitations !== 'failed' ? (
              <Button variant="ghost" onClick={() => router.push(nextRoute)}>
                {t('common.skip')}
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
