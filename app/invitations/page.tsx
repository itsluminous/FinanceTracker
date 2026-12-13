'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Check, Mail, Users } from 'lucide-react';
import { AppHeader } from '@/components/app-header';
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

  const showStartCard = hasFamily === false && invitations !== 'failed';

  const invitationsCard = (
    <section className="rounded-lg border border-brand/50 bg-card p-5 shadow-sm" aria-labelledby="invitations-heading">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand" aria-hidden="true">
          <Mail className="h-5 w-5" />
        </span>
        <h2 id="invitations-heading" className="font-semibold">
          {t('invitations.joinTitle')}
        </h2>
      </div>
      <div className="mt-4 space-y-4">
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
                  <h3 className="text-[15px] font-medium">{family}</h3>
                  <p className="text-sm text-muted-foreground">{t('invitations.asName', { name: invite.displayName })}</p>
                  <div className="mt-3 flex gap-2">
                    <Button
                      className="flex-1 bg-brand text-brand-foreground hover:bg-brand/90"
                      onClick={() => onAccept(invite)}
                      aria-disabled={busyId !== null || undefined}
                      aria-label={t('invitations.acceptLabel', { family })}
                    >
                      <Check aria-hidden="true" />
                      {busy ? t('auth.working') : t('invitations.accept')}
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1"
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

        {!showStartCard && (hasFamily === true || invitations !== 'failed') && (
          <Button variant="ghost" onClick={() => router.push(nextRoute)}>
            {t('common.skip')}
          </Button>
        )}
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-background">
      <AppHeader showEye={false} />
      <main className={showStartCard ? 'mx-auto max-w-[920px] px-4 py-8 lg:py-14' : 'mx-auto max-w-md px-4 py-8 lg:py-14'}>
        <h1 className="text-[26px] font-bold lg:text-center lg:text-[28px]">{t('invitations.title')}</h1>
        <p className="mb-6 mt-1 text-muted-foreground lg:mb-8 lg:text-center">{t('invitations.description')}</p>
        {showStartCard ? (
          <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-6">
            {invitationsCard}
            <section className="rounded-lg border border-border bg-card p-5 shadow-sm" aria-labelledby="start-heading">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand" aria-hidden="true">
                  <Users className="h-5 w-5" />
                </span>
                <div>
                  <h2 id="start-heading" className="font-semibold">
                    {t('invitations.startTitle')}
                  </h2>
                  <p className="text-[13px] text-muted-foreground">{t('invitations.startBody')}</p>
                </div>
              </div>
              <Button variant="outline" className="mt-4 w-full" onClick={() => router.push(ROUTES.createFamily)}>
                {t('invitations.orCreate')}
              </Button>
            </section>
          </div>
        ) : (
          invitationsCard
        )}
      </main>
    </div>
  );
}
