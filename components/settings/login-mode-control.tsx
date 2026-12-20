'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { badgeVariants } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { FormError } from '@/components/vault/vault-forms';
import { setProviderLoginMode } from '@/lib/db/provider-logins';
import type { Db, DbErrorCode } from '@/lib/db/types';
import { t, type MessageKey } from '@/lib/i18n';
import { LOGIN_MODE_ORDER, offeredLoginModes, type LoginMode, type ProviderEntry } from '@/lib/providers/registry';
import { raiseLoginModeCap, type LoginPolicy } from '@/lib/refresh';
import { appPolicyStore, onLoginPolicyWritten } from '@/lib/refresh-ui/app-policy-store';

const NAME: Record<LoginMode, MessageKey> = {
  user_types: 'accounts.loginMode.user_types',
  autofill: 'accounts.loginMode.autofill',
  auto: 'accounts.loginMode.auto',
};
const BODY: Record<LoginMode, MessageKey> = {
  user_types: 'accounts.loginMode.user_typesBody',
  autofill: 'accounts.loginMode.autofillBody',
  auto: 'accounts.loginMode.autoBody',
};

const rank = (m: LoginMode) => LOGIN_MODE_ORDER.indexOf(m);
const day = (ms: number) => format(new Date(ms), 'd MMM yyyy');

function errorText(code: DbErrorCode): string {
  if (code === 'network') return t('accounts.error.network');
  if (code === 'not_found') return t('accounts.error.gone');
  return t('accounts.loginMode.saveFailed');
}

/**
 * How the refresh logs in to one login: the person types it, the app fills it and the person taps
 * Login, or the app also taps Login (kupraki's pick, option D: the card says "Logs in: <mode>" and
 * Change opens a sheet with the three options, as BankrollTracker's card offers them). The card
 * shows the mode the next run will use, so after a bank's security prompt it reads "I type the
 * login" with a Paused chip, the switch BankrollTracker makes after a failed automatic login.
 * A new login starts at filling where the provider offers it (kupraki's answer; Settings writes it on insert, see defaultLoginMode). Only a
 * provider whose reader runs in the Android app offers a choice, up to the most its reader allows.
 * The choice is the most the engine may do: a cap set after the bank's security prompt still
 * lowers it, and the options above that cap are shown as paused. The mode is not a secret, so no
 * vault is needed.
 *
 * `loginName` (the provider and the login's label) goes into the group's and the button's
 * accessible names, so each card's control is told apart from the next card's.
 */
export function LoginModeControl({
  db,
  loginId,
  loginName,
  mode,
  provider,
  now = Date.now,
}: {
  db: Db;
  loginId: string;
  loginName: string;
  mode: LoginMode;
  provider: ProviderEntry;
  now?: () => number;
}) {
  const base = useId();
  const offered = offeredLoginModes(provider);
  const [saved, setSaved] = useState<LoginMode>(mode);
  /** The option being saved: shown checked at once, put back if the save fails. */
  const [pending, setPending] = useState<LoginMode | null>(null);
  const [raising, setRaising] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [policy, setPolicy] = useState<LoginPolicy | null>(null);
  const gen = useRef(0);
  const groupRef = useRef<HTMLDivElement>(null);
  /** Counts refusals, so the same refusal twice is a new node in the live region and is read again. */
  const [statusKey, setStatusKey] = useState(0);
  const [open, setOpen] = useState(false);
  /** The newest choice made while a save was in flight: saved when that save settles (the last choice wins). */
  const queued = useRef<LoginMode | null>(null);
  /** Set when the focused button in the cap notice is about to go away: focus moves after the commit. */
  const focusAfterCommit = useRef<'choice' | 'notice' | null>(null);
  /** True from the start of a save loop to its end, in the same tick: the gate for a new save. */
  const saving = useRef(false);
  const savedRef = useRef<LoginMode>(mode);
  /** The latest shown choice, for the raised status, which is set after an await. */
  const shownRef = useRef<LoginMode>(mode);
  const checking = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  /** The mode the person had chosen before this card was shown: still choosable while paused (the cap still applies). */
  const chosenBefore = useRef<LoginMode>(offered.includes(mode) ? mode : offered[offered.length - 1]);

  /** Reads the cap: the view read, 'failed' when the read threw, 'superseded' when a newer read took over. */
  const readPolicy = useCallback(async (): Promise<LoginPolicy | null | 'failed' | 'superseded'> => {
    const g = ++gen.current;
    try {
      // The same store the engine reads, so a cap it wrote but the database has not confirmed shows too.
      const p = await appPolicyStore(db).getLoginPolicy(loginId);
      if (g !== gen.current) return 'superseded';
      setPolicy(p);
      return p;
    } catch {
      // The engine still applies the real cap; the radios stay as saved.
      return g === gen.current ? 'failed' : 'superseded';
    }
  }, [db, loginId]);
  useEffect(() => {
    // The cap lives in Supabase: the external system this effect reads.
    void readPolicy();
  }, [readPolicy]);
  useEffect(
    // A run started from this page (the header menu's Refresh) can cap the login while the card is
    // shown: read the cap again whenever the shared store writes this login's policy (D1-C2).
    () =>
      offered.length > 1
        ? onLoginPolicyWritten((id) => {
            if (id === loginId) void readPolicy();
          })
        : undefined,
    [loginId, readPolicy, offered.length],
  );

  const cap = policy?.modeCap ?? null;
  const capped = offered.length > 1 && cap !== null && rank(cap) < rank(offered[offered.length - 1]);
  const [focusTick, setFocusTick] = useState(0);
  useLayoutEffect(() => {
    // After the render that changed the notice, not after the await: until then the checked radio
    // may still be paused, and the button that had focus is about to go. Before paint, so focus
    // never rests on the page in between.
    const want = focusAfterCommit.current;
    if (!want) return;
    if (want === 'choice' && capped) return;
    focusAfterCommit.current = null;
    // Only when focus was dropped with the button that went: a person who moved on during the read,
    // even within this card, is not moved (the radios save on arrow keys).
    // The sheet takes focus itself when the focused button goes (Radix's focus trap): that is dropped too.
    const active = document.activeElement;
    if (active && active !== document.body && active !== sheetRef.current) return;
    if (want === 'choice') groupRef.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
    else noticeRef.current?.focus();
  }, [capped, focusTick]);

  if (offered.length < 2) return null;

  const isPaused = (m: LoginMode) => capped && rank(m) > rank(cap);
  /** A paused option choose() refuses: all but the one chosen before, which is shown and read as available. */
  const isRefused = (m: LoginMode) => isPaused(m) && m !== chosenBefore.current;
  const current: LoginMode = queued.current ?? pending ?? saved;
  // A saved mode the provider no longer offers reads as its highest offer, as the engine lowers it.
  const shown: LoginMode = offered.includes(current) ? current : offered[offered.length - 1];
  shownRef.current = shown;
  // A cap with no security prompt on record is one the store could not vouch for (it could not be
  // read), so its cool-off date is not real: offer Check again instead of a date.
  const known = policy?.lastSecurityPromptAt != null;
  /** A cap on a policy the store could not vouch for (no security prompt on record): its date is not real. */
  const unvouchedCap = (p: LoginPolicy | null | 'failed' | 'superseded') => p === 'failed' || (p !== null && p !== 'superseded' && p.modeCap !== null && p.lastSecurityPromptAt == null);

  const choose = async (value: string) => {
    const next = value as LoginMode;
    if (!offered.includes(next)) return;
    // A paused option is refused, except the one the person had chosen before: going back to it
    // after reading the options with the arrow keys is no raise, as the cap still applies.
    if (isRefused(next)) {
      setError(null);
      setStatusKey((n) => n + 1);
      setStatus(t('accounts.loginMode.pausedRefused', { mode: t(NAME[next]) }));
      return;
    }
    if (saving.current) {
      // A save is in flight: keep the newest choice, shown checked, and save it when that one settles.
      queued.current = next;
      setPending(next);
      return;
    }
    if (next === savedRef.current) return;
    saving.current = true;
    setPending(next);
    setError(null);
    setStatus(null);
    let target = next;
    let lastSaved: LoginMode = savedRef.current;
    let failure: DbErrorCode | null = null;
    for (;;) {
      const result = await setProviderLoginMode(db, loginId, target);
      if (!result.ok) {
        failure = result.error;
        break;
      }
      lastSaved = target;
      // The card states what the database holds after each save, not only after the last (D2-C8).
      setSaved(target);
      const wanted = queued.current;
      if (wanted === null || wanted === lastSaved) break;
      target = wanted;
    }
    // Ends in the same tick as the last await: a choice made after this starts a new save.
    queued.current = null;
    saving.current = false;
    const changed = lastSaved !== savedRef.current;
    savedRef.current = lastSaved;
    setSaved(lastSaved);
    setPending(null);
    if (failure) {
      // What the database holds is shown, and said, next to the error.
      setStatus(changed ? t('accounts.loginMode.saved', { mode: t(NAME[lastSaved]) }) : null);
      setError(errorText(failure));
    } else {
      setStatus(t('accounts.loginMode.saved', { mode: t(NAME[lastSaved]) }));
    }
  };

  const raise = async () => {
    if (raising) return;
    setRaising(true);
    setError(null);
    setStatus(null);
    try {
      const r = await raiseLoginModeCap(appPolicyStore(db), loginId, now());
      // Either way the button may go: focus moves after the commit, to the choice if the cap is
      // gone, otherwise to the notice, which says what is left.
      focusAfterCommit.current = 'choice';
      const fresh = await readPolicy();
      if (fresh === 'superseded') {
        focusAfterCommit.current = null;
        return;
      }
      if (fresh !== 'failed' && (fresh === null || fresh.modeCap === null)) {
        // No cap now. A refused raise can see this too, when its own read failed but this one did not.
        setStatus(r.ok ? t('accounts.loginMode.raised', { mode: t(NAME[shownRef.current]) }) : t('accounts.loginMode.checkedClear'));
        return;
      }
      focusAfterCommit.current = 'notice';
      setFocusTick((n) => n + 1);
      // Refused, or the read after it failed: the date comes only from a policy read with a prompt on record.
      if (unvouchedCap(fresh)) setError(t('accounts.loginMode.checkFailed'));
      else setStatus(t('accounts.loginMode.checkedPaused'));
    } catch {
      setError(t('accounts.loginMode.saveFailed'));
    } finally {
      setRaising(false);
    }
  };

  const checkAgain = async () => {
    // One check at a time: a second tap while one runs does nothing (not disabled, which drops focus).
    if (checking.current) return;
    checking.current = true;
    setError(null);
    setStatus(null);
    focusAfterCommit.current = 'choice';
    try {
      const fresh = await readPolicy();
      if (fresh === 'superseded') {
        focusAfterCommit.current = null;
        return;
      }
      if (unvouchedCap(fresh)) {
        focusAfterCommit.current = null;
        setError(t('accounts.loginMode.checkFailed'));
      } else if (fresh !== null && fresh !== 'failed' && fresh.modeCap !== null) {
        // Still paused for real: the button may turn into the cool-off line, so focus the notice.
        focusAfterCommit.current = 'notice';
        setFocusTick((n) => n + 1);
        setStatus(t('accounts.loginMode.checkedPaused'));
      } else {
        setStatus(t('accounts.loginMode.checkedClear'));
      }
    } finally {
      checking.current = false;
    }
  };

  const blockedUntil = known ? (policy?.raiseBlockedUntil ?? null) : null;
  const coolOffEnd = blockedUntil !== null && blockedUntil > now() ? blockedUntil : null;
  const unvouched = capped && !known && policy?.raiseBlockedUntil != null && policy.raiseBlockedUntil > now();
  const titleId = `${base}-title`;
  const noticeId = `${base}-notice`;
  const errorId = `${base}-error`;

  // What the next run uses: the choice the database holds (not one still saving, D1-C1), lowered
  // by a cap after a security prompt.
  const savedShown: LoginMode = offered.includes(saved) ? saved : offered[offered.length - 1];
  const runs: LoginMode = capped && cap !== null && rank(cap) < rank(savedShown) ? cap : savedShown;
  const lowered = runs !== savedShown;
  const hdfcNoteId = `${base}-hdfc`;
  const savedChoiceId = `${base}-savedChoice`;
  const showSavedChoice = capped && lowered && !unvouched;
  // In reading order: the notice, the saved choice it explains, the HDFC note, then any error (D3-A3).
  const groupDescribed =
    [capped ? noticeId : null, showSavedChoice ? savedChoiceId : null, provider.id === 'hdfc' ? hdfcNoteId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  const cardErrorId = `${base}-card-error`;
  /** The line under the card's mode while a cap applies (BankrollTracker words the switched and the kept case apart). */
  const cardCapText = (): string => {
    const date = known && policy?.lastSecurityPromptAt != null ? day(policy.lastSecurityPromptAt) : null;
    const head = lowered
      ? date !== null
        ? t('accounts.loginMode.cardPaused', { mode: t(NAME[runs]), date })
        : t('accounts.loginMode.cardPausedNoDate', { mode: t(NAME[runs]) })
      : date !== null
        ? t('accounts.loginMode.cardPausedKept', { date })
        : t('accounts.loginMode.cardPausedKeptNoDate');
    const tail = coolOffEnd !== null ? t('accounts.loginMode.cardCoolOff', { date: day(coolOffEnd) }) : known && !unvouched ? t('accounts.loginMode.cardCanRaise') : null;
    return tail ? `${head} ${tail}` : head;
  };
  const openSheet = (o: boolean) => {
    setOpen(o);
    if (o) {
      // A stale "Saved" or error from an earlier visit is not shown again, and the cap is read fresh
      // (D1-A8, D2-C3, D1-C2). One still in flight keeps its result.
      setStatus(null);
      if (!saving.current && !checking.current && !raising) setError(null);
      void readPolicy();
    } else if (!saving.current && !checking.current && !raising) {
      setStatus(null);
    }
  };

  return (
    <div className="space-y-2 border-t border-border pt-3" data-testid={`login-mode-${loginId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm" data-testid={`login-mode-line-${loginId}`}>
          <span className="text-muted-foreground">{t('accounts.loginMode.logsIn')}</span> <span className="font-medium">{t(NAME[runs])}</span>
          {capped ? (
            <>
              {' '}
              <span className={cn(badgeVariants({ variant: 'secondary' }), 'align-middle font-normal')}>{t('accounts.loginMode.pausedChip')}</span>
            </>
          ) : null}
        </p>
        <Button ref={changeRef} variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => openSheet(true)} aria-haspopup="dialog" aria-label={t('accounts.loginMode.changeAria', { login: loginName })} aria-describedby={!open && error ? cardErrorId : undefined}>
          {t('accounts.loginMode.change')}
        </Button>
      </div>
      {capped ? <p className="text-xs text-muted-foreground">{cardCapText()}</p> : null}
      {/* While the sheet is closed, a save or check that settles later is still said, and shown, here (D1-A2). */}
      <p role="status" className="text-xs text-muted-foreground empty:sr-only">
        {!open && status ? <span key={statusKey}>{status}</span> : null}
      </p>
      {!open ? <FormError id={cardErrorId} text={error} /> : null}
      <Dialog open={open} onOpenChange={openSheet}>
        <DialogContent
          ref={sheetRef}
          className="max-h-[90vh] overflow-y-auto"
          // Back to Change on close: it is not a DialogTrigger, so Radix has nothing to return to (D1-A1).
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            changeRef.current?.focus();
          }}
          // Open on the checked radio, as Tab into the group would. Radix's default is the first one.
          onOpenAutoFocus={(e) => {
            const checked = groupRef.current?.querySelector<HTMLInputElement>('input:checked');
            if (!checked) return;
            e.preventDefault();
            checked.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('accounts.loginMode.groupName', { login: loginName })}</DialogTitle>
            <DialogDescription>{t('accounts.loginMode.sheetBody')}</DialogDescription>
          </DialogHeader>
    <div className="space-y-2">
      {/* The group's label. The sheet's title already names the login, so the group is not named twice (D1-A6). */}
      <p id={titleId} className="text-sm font-medium">
        {t('accounts.loginMode.title')}
      </p>
      <div ref={groupRef}>
      <RadioGroup
        value={shown}
        onValueChange={(v) => void choose(v)}
        aria-labelledby={titleId}
        aria-describedby={groupDescribed}
        aria-busy={pending !== null || undefined}
        className="grid gap-2"
      >
        {offered.map((m) => {
          const id = `${base}-${m}`;
          const paused = isPaused(m);
          const refused = isRefused(m);
          return (
            <label
              key={m}
              htmlFor={id}
              className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-aria-disabled:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              {/* Paused, not disabled: a disabled checked radio takes the whole group out of the Tab order. choose() refuses it. */}
              <RadioGroupItem id={id} value={m} aria-disabled={refused || undefined} aria-labelledby={`${id}-name`} aria-describedby={`${id}-body`} className="mt-0.5 aria-disabled:opacity-50" />
              <span className="min-w-0">
                <span id={`${id}-name`} className={refused && shown !== m ? 'block text-sm font-medium text-muted-foreground' : 'block text-sm font-medium'}>
                  {t(NAME[m])}
                </span>
                <span id={`${id}-body`} className="mt-0.5 block text-xs text-foreground">
                  {paused ? `${t('accounts.loginMode.pausedTag')} ` : ''}
                  {t(BODY[m])}
                </span>
              </span>
            </label>
          );
        })}
      </RadioGroup>
      </div>
      {provider.id === 'hdfc' ? <p id={hdfcNoteId} className="text-xs text-muted-foreground">{t('accounts.loginMode.hdfcNote')}</p> : null}
      {capped ? (
        <div ref={noticeRef} tabIndex={-1} role="group" aria-labelledby={noticeId} aria-describedby={[showSavedChoice ? savedChoiceId : null, coolOffEnd !== null ? `${base}-coolOff` : null].filter(Boolean).join(' ') || undefined} className="space-y-2 rounded-md border border-border bg-muted/40 p-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`login-mode-cap-${loginId}`}>
          <p id={noticeId}>
            {known && policy?.lastSecurityPromptAt != null
              ? t(lowered ? 'accounts.loginMode.paused' : 'accounts.loginMode.pausedKept', { date: day(policy.lastSecurityPromptAt) })
              : t(lowered ? 'accounts.loginMode.pausedNoDate' : 'accounts.loginMode.pausedKeptNoDate')}
          </p>
          {showSavedChoice ? <p id={savedChoiceId}>{t('accounts.loginMode.savedChoice', { mode: t(NAME[savedShown]) })}</p> : null}
          {unvouched ? (
            <Button key="check" size="sm" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => void checkAgain()} aria-label={t('accounts.loginMode.checkAgainAria', { login: loginName })}>
              {t('accounts.loginMode.checkAgain')}
            </Button>
          ) : coolOffEnd === null ? (
            <Button key="raise" size="sm" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => void raise()} aria-disabled={raising || undefined} aria-label={t('accounts.loginMode.raiseAria', { login: loginName })}>
              {t('accounts.loginMode.raise')}
            </Button>
          ) : (
            <p id={`${base}-coolOff`} className="text-muted-foreground">{t('accounts.loginMode.coolOff', { date: day(coolOffEnd) })}</p>
          )}
        </div>
      ) : null}
      <p role="status" className="text-xs text-muted-foreground empty:sr-only">
        {status ? <span key={statusKey}>{status}</span> : null}
      </p>
      <FormError id={errorId} text={error} />
    </div>
          <DialogFooter>
            <Button type="button" onClick={() => openSheet(false)}>
              {t('accounts.loginMode.done')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
