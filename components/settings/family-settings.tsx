'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, History, Mail, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSession } from '@/components/auth-handler';
import { Avatar } from '@/components/family-panel';
import { useSettingsFamily } from '@/components/settings/settings-shell';
import { useToast } from '@/hooks/use-toast';
import type { MemberLevel, MemberStatus } from '@/lib/database.types';
import type { DbErrorCode } from '@/lib/db/types';
import {
  claimPlaceholder,
  invitePlaceholder,
  inviteMember,
  leaveFamily,
  normalizeEmail,
  restoreMember,
  revokeMember,
  setMemberLevel,
  type FamilyMember,
} from '@/lib/db/members';
import { t, type MessageKey } from '@/lib/i18n';
import { resolveLanding } from '@/lib/landing';
import { PAGES } from '@/lib/routes';
import { cn } from '@/lib/utils';

type Message = { text: string; error: boolean };

/** What a failed change says. The database's own message is never shown. */
function errorText(error: DbErrorCode): string {
  switch (error) {
    case 'last_admin':
      return t('family.lastAdmin');
    case 'not_allowed':
      return t('family.notAllowed');
    case 'duplicate':
    case 'already_in_family':
      return t('family.duplicate');
    case 'invalid':
      return t('family.invalidEmail');
    case 'network':
      return t('family.network');
    default:
      return t('family.failed');
  }
}

/**
 * Taking over a placeholder is refused (not_allowed) when the admin's own row
 * already has values or logins: claim_placeholder keeps both rows apart then.
 */
function claimErrorText(error: DbErrorCode): string {
  return error === 'not_allowed' ? t('family.claimNotEmpty') : errorText(error);
}

const CONFIRM_TEXT: Record<'remove' | 'cancelInvite' | 'claim', { title: MessageKey; body: MessageKey; confirm: MessageKey; done: MessageKey }> = {
  remove: { title: 'family.removeTitle', body: 'family.removeBody', confirm: 'family.actions.remove', done: 'family.removed' },
  cancelInvite: { title: 'family.cancelInviteTitle', body: 'family.cancelInviteBody', confirm: 'family.actions.cancelInvite', done: 'family.inviteCancelled' },
  claim: { title: 'family.claimTitle', body: 'family.claimBody', confirm: 'family.claimConfirm', done: 'family.claimed' },
};

const CHIP: Record<MemberStatus, { icon: typeof Check; className: string }> = {
  active: { icon: Check, className: 'border-brand/35 bg-brand-soft text-brand' },
  invited: { icon: Mail, className: 'border-dashed border-muted-foreground text-foreground' },
  revoked: { icon: X, className: 'border-transparent bg-muted text-foreground' },
  declined: { icon: X, className: 'border-border text-destructive-text' },
  placeholder: { icon: History, className: 'border-border text-foreground' },
};

export function StatusChip({ status }: { status: MemberStatus }) {
  const { icon: Icon, className } = CHIP[status];
  return (
    <span className={cn('inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-semibold', className)}>
      <Icon className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
      {t(`member.status.${status}` as MessageKey)}
    </span>
  );
}

function subline(member: FamilyMember): string {
  if (member.status === 'active') return member.invitedEmail ?? t('family.sub.active');
  return t(`family.sub.${member.status}` as MessageKey);
}

type Confirm = { kind: 'remove' | 'cancelInvite' | 'claim'; member: FamilyMember } | { kind: 'leave' } | null;

/**
 * Settings > Family. Admins see each person's status and level, and can
 * invite, change a level, remove with a confirmation, invite again, and give
 * an email to a placeholder. An admin can also take over a placeholder as
 * their own history ("This is me"), for example their profile from the old
 * app, while their own row has nothing saved. Members see who is in the
 * family and can leave.
 * The database checks every change again.
 */
export function FamilySettings() {
  const router = useRouter();
  const { toast } = useToast();
  const { db, user } = useSession();
  const { family, reload, refresh } = useSettingsFamily();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [emailFor, setEmailFor] = useState<FamilyMember | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  if (family.kind === 'loading') {
    return (
      <div role="status" className="space-y-3">
        <span className="sr-only">{t('settings.loading')}</span>
        <div aria-hidden="true" className="h-6 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div aria-hidden="true" className="h-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
      </div>
    );
  }
  if (family.kind === 'error' || !db || !user) {
    return (
      <div className="space-y-4">
        <p role="alert">{t('family.loadFailed')}</p>
        <Button onClick={() => void reload()}>{t('common.tryAgain')}</Button>
      </div>
    );
  }

  const { membership, members } = family;
  const isAdmin = membership.level === 'admin';

  const say = (next: Message) => {
    setMessage(next);
    // Focus moves to the message, so a screen reader hears it and keyboard users keep their place.
    requestAnimationFrame(() => messageRef.current?.focus());
  };

  /** Run one change, then read the family again. Nothing changes on screen until the database agrees. */
  const run = async (
    key: string,
    change: () => Promise<{ ok: boolean; error?: DbErrorCode }>,
    success: string,
    failure: (error: DbErrorCode) => string = errorText,
  ) => {
    if (busy) return false;
    setBusy(key);
    setMessage(null);
    const result = await change();
    if (result.ok) await refresh();
    setBusy(null);
    say(result.ok ? { text: success, error: false } : { text: failure(result.error ?? 'unknown'), error: true });
    return result.ok;
  };

  const levelWord = (level: MemberLevel) => t(`member.level.${level}` as MessageKey);

  const onLeave = async () => {
    if (busy) return;
    setBusy('leave');
    const result = await leaveFamily(db, user.id);
    setBusy(null);
    setConfirm(null);
    if (!result.ok) {
      say({ text: errorText(result.error), error: true });
      return;
    }
    toast({ title: t('family.left') });
    router.replace(await resolveLanding(db));
  };

  return (
    <div>
      <h1 className="text-[22px] font-bold">{membership.familyName}</h1>
      <p className="mb-3 mt-1 text-muted-foreground">{t(isAdmin ? 'family.intro' : 'family.introMember')}</p>
      <div ref={messageRef} tabIndex={-1} aria-live="polite" className="outline-none">
        {message && (
          <p role={message.error ? 'alert' : 'status'} className={cn('mb-3 text-sm', message.error && 'text-destructive-text')}>
            {message.text}
          </p>
        )}
      </div>
      <ul aria-label={t('family.listLabel')}>
        {members.map((member) => {
          const you = member.userId === user.id && member.status === 'active';
          return (
            <li key={member.id} className="flex flex-wrap items-center gap-3 border-b border-border py-3 last:border-b-0">
              <Avatar name={member.displayName} size="md" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {member.displayName}
                  {you && <span className="ml-1 font-normal text-muted-foreground">{t('home.you')}</span>}
                </p>
                <p className="truncate text-[13px] text-muted-foreground">{subline(member)}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <StatusChip status={member.status} />
                  {member.status !== 'placeholder' && (
                    <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2 text-xs font-medium text-secondary-foreground">
                      {levelWord(member.level)}
                    </span>
                  )}
                </div>
              </div>
              {isAdmin && !you && (
                <AdminActions
                  member={member}
                  busy={busy === member.id}
                  onLevel={(level) =>
                    void run(member.id, () => setMemberLevel(db, member.id, level), t('family.levelChanged', { name: member.displayName, level: levelWord(level) }))
                  }
                  onRemove={() => setConfirm({ kind: member.status === 'invited' ? 'cancelInvite' : 'remove', member })}
                  onRestore={() =>
                    void run(member.id, () => restoreMember(db, member.id), t('family.restored', { name: member.displayName }))
                  }
                  onAddEmail={() => setEmailFor(member)}
                  onClaim={() => setConfirm({ kind: 'claim', member })}
                />
              )}
            </li>
          );
        })}
      </ul>

      {isAdmin && (
        <InviteForm
          busy={busy === 'invite'}
          onInvite={async (email, displayName, level) =>
            run('invite', () => inviteMember(db, membership.familyId, { email, displayName, level }), t('family.invited', { name: displayName.trim() }))
          }
        />
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button variant="outline" className="text-destructive-text" onClick={() => setConfirm({ kind: 'leave' })}>
          {t('family.leave')}
        </Button>
        <Button asChild variant="ghost">
          <Link href={PAGES.invitations}>{t('family.invitationsLink')}</Link>
        </Button>
      </div>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && !busy && setConfirm(null)}>
        <DialogContent className="max-w-md bg-card">
          {confirm && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {confirm.kind === 'leave'
                    ? t('family.leaveTitle', { family: membership.familyName })
                    : t(CONFIRM_TEXT[confirm.kind].title, { name: confirm.member.displayName })}
                </DialogTitle>
                <DialogDescription>
                  {confirm.kind === 'leave'
                    ? t('family.leaveBody')
                    : t(CONFIRM_TEXT[confirm.kind].body, { name: confirm.member.displayName })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setConfirm(null)}>
                  {t('family.keep')}
                </Button>
                <Button
                  variant={confirm.kind === 'claim' ? 'default' : 'destructive'}
                  aria-disabled={busy !== null || undefined}
                  onClick={async () => {
                    if (confirm.kind === 'leave') {
                      await onLeave();
                      return;
                    }
                    if (busy) return;
                    const { member } = confirm;
                    const done = t(CONFIRM_TEXT[confirm.kind].done, { name: member.displayName });
                    setConfirm(null);
                    if (confirm.kind === 'claim') {
                      await run(member.id, () => claimPlaceholder(db, member.id), done, claimErrorText);
                      return;
                    }
                    await run(member.id, () => revokeMember(db, member.id), done);
                  }}
                >
                  {confirm.kind === 'leave' ? t('family.leave') : t(CONFIRM_TEXT[confirm.kind].confirm)}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AddEmailDialog
        key={emailFor?.id ?? 'none'}
        member={emailFor}
        busy={emailFor !== null && busy === emailFor.id}
        onClose={() => setEmailFor(null)}
        onSubmit={async (email) => {
          // Another change is still running: keep the dialog and the email, and say so.
          if (!emailFor) return null;
          if (busy) return t('family.failed');
          const member = emailFor;
          // A failure stays in the dialog, where the admin is looking, with the typed email kept.
          setBusy(member.id);
          setMessage(null);
          const result = await invitePlaceholder(db, member.id, email);
          if (!result.ok) {
            setBusy(null);
            return errorText(result.error ?? 'unknown');
          }
          await refresh();
          setBusy(null);
          setEmailFor(null);
          say({ text: t('family.emailAdded', { name: member.displayName }), error: false });
          return null;
        }}
      />
    </div>
  );
}

function AdminActions({
  member,
  busy,
  onLevel,
  onRemove,
  onRestore,
  onAddEmail,
  onClaim,
}: {
  member: FamilyMember;
  busy: boolean;
  onLevel: (level: MemberLevel) => void;
  onRemove: () => void;
  onRestore: () => void;
  onAddEmail: () => void;
  onClaim: () => void;
}) {
  const name = member.displayName;
  const label = (action: MessageKey) => t('family.actionLabel', { action: t(action), name });
  const disabled = busy || undefined;
  const actions: { key: MessageKey; onClick: () => void; danger?: boolean }[] = [];
  if (member.status === 'placeholder') {
    actions.push({ key: 'family.actions.addEmail', onClick: onAddEmail }, { key: 'family.actions.claim', onClick: onClaim });
  }
  if (member.status === 'revoked' || member.status === 'declined') actions.push({ key: 'family.actions.inviteAgain', onClick: onRestore });
  // Level changes are offered on active members only (kupraki's call); an invite carries the level chosen when it was sent.
  if (member.status === 'active') {
    actions.push(
      member.level === 'admin'
        ? { key: 'family.actions.makeMember', onClick: () => onLevel('member') }
        : { key: 'family.actions.makeAdmin', onClick: () => onLevel('admin') },
    );
  }
  if (member.status === 'active') actions.push({ key: 'family.actions.remove', onClick: onRemove, danger: true });
  if (member.status === 'invited') actions.push({ key: 'family.actions.cancelInvite', onClick: onRemove, danger: true });
  return (
    <div className="flex flex-wrap gap-1">
      {actions.map((action) => (
        <Button
          key={action.key}
          variant="ghost"
          size="sm"
          className={cn('h-11 font-semibold', action.danger ? 'text-destructive-text' : 'text-brand')}
          aria-label={label(action.key)}
          aria-disabled={disabled}
          onClick={() => !busy && action.onClick()}
        >
          {t(action.key)}
        </Button>
      ))}
    </div>
  );
}

function InviteForm({ busy, onInvite }: { busy: boolean; onInvite: (email: string, name: string, level: MemberLevel) => Promise<boolean> }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [level, setLevel] = useState<MemberLevel>('member');
  const [errors, setErrors] = useState<{ email?: string; name?: string }>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const next: { email?: string; name?: string } = {};
    if (!normalizeEmail(email)) next.email = t('family.invalidEmail');
    if (!name.trim()) next.name = t('family.nameRequired');
    setErrors(next);
    if (next.email) return emailRef.current?.focus();
    if (next.name) return nameRef.current?.focus();
    const ok = await onInvite(email, name, level);
    if (ok) {
      setEmail('');
      setName('');
      setLevel('member');
    }
  };

  return (
    <form className="mt-2 border-t border-border pt-5" noValidate onSubmit={submit} aria-labelledby="invite-title">
      <h2 id="invite-title" className="text-base font-semibold">
        {t('family.inviteTitle')}
      </h2>
      <p className="mb-3.5 mt-1 text-[13px] text-muted-foreground">{t('family.inviteHelp')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="invite-email" className="mb-1.5 block text-sm font-medium">
            {t('family.email')}
          </label>
          <Input
            ref={emailRef}
            id="invite-email"
            type="email"
            autoComplete="off"
            placeholder={t('family.emailPlaceholder')}
            className="h-11"
            value={email}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'invite-email-error' : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
          {errors.email && (
            <p id="invite-email-error" role="alert" className="mt-1 text-sm text-destructive-text">
              {errors.email}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="invite-name" className="mb-1.5 block text-sm font-medium">
            {t('family.name')}
          </label>
          <Input
            ref={nameRef}
            id="invite-name"
            autoComplete="off"
            placeholder={t('family.namePlaceholder')}
            className="h-11"
            value={name}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? 'invite-name-error' : undefined}
            onChange={(e) => setName(e.target.value)}
          />
          {errors.name && (
            <p id="invite-name-error" role="alert" className="mt-1 text-sm text-destructive-text">
              {errors.name}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <fieldset>
          <legend className="mb-1.5 block text-sm font-medium">{t('family.level')}</legend>
          <div className="inline-flex gap-0.5 rounded-md bg-muted p-[3px]">
            {(['member', 'admin'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={level === value}
                onClick={() => setLevel(value)}
                className={cn(
                  'h-9 min-w-20 rounded px-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  level === value && 'bg-background font-bold shadow-sm ring-1 ring-border',
                )}
              >
                {t(`member.level.${value}` as MessageKey)}
              </button>
            ))}
          </div>
        </fieldset>
        <Button type="submit" className="bg-brand text-brand-foreground hover:bg-brand/90" aria-disabled={busy || undefined}>
          <Mail aria-hidden="true" />
          {busy ? t('family.sending') : t('family.sendInvite')}
        </Button>
      </div>
    </form>
  );
}

function AddEmailDialog({
  member,
  busy,
  onClose,
  onSubmit,
}: {
  member: FamilyMember | null;
  busy: boolean;
  onClose: () => void;
  /** Resolves to an error to show in the dialog, or null when the invite went out. */
  onSubmit: (email: string) => Promise<string | null>;
}) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = () => {
    setEmail('');
    setError(null);
    onClose();
  };
  const fail = (text: string) => {
    setError(text);
    inputRef.current?.focus();
  };
  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => {
        if (open || busy) return;
        close();
      }}
    >
      <DialogContent className="max-w-md bg-card">
        {member && (
          <form
            noValidate
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy) return;
              if (!normalizeEmail(email)) {
                fail(t('family.invalidEmail'));
                return;
              }
              setError(null);
              const failure = await onSubmit(email);
              if (failure) fail(failure);
              else setEmail('');
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>{t('family.addEmailTitle', { name: member.displayName })}</DialogTitle>
              <DialogDescription>{t('family.addEmailBody', { name: member.displayName })}</DialogDescription>
            </DialogHeader>
            <div>
              <label htmlFor="placeholder-email" className="mb-1.5 block text-sm font-medium">
                {t('family.email')}
              </label>
              <Input
                ref={inputRef}
                id="placeholder-email"
                type="email"
                autoComplete="off"
                className="h-11"
                placeholder={t('family.emailPlaceholder')}
                value={email}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'placeholder-email-error' : undefined}
                onChange={(e) => setEmail(e.target.value)}
              />
              {error && (
                <p id="placeholder-email-error" role="alert" className="mt-1 text-sm text-destructive-text">
                  {error}
                </p>
              )}
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" aria-disabled={busy || undefined} onClick={() => !busy && close()}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" className="bg-brand text-brand-foreground hover:bg-brand/90" aria-disabled={busy || undefined}>
                {busy ? t('family.sending') : t('family.sendInvite')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
