'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { FormError } from '@/components/vault/vault-forms';
import { setProviderLoginMode } from '@/lib/db/provider-logins';
import type { Db, DbErrorCode } from '@/lib/db/types';
import { t, type MessageKey } from '@/lib/i18n';
import { LOGIN_MODE_ORDER, offeredLoginModes, type LoginMode, type ProviderEntry } from '@/lib/providers/registry';
import { raiseLoginModeCap, type LoginPolicy } from '@/lib/refresh';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';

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
 * Login, or the app also taps Login. A new login starts at typing (the column default). Only a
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
  /** The newest choice made while a save was in flight: saved when that save settles (the last choice wins). */
  const queued = useRef<LoginMode | null>(null);
  /** Set when the cap notice (and the focused button in it) is about to go away: focus the choice after the commit. */
  const focusAfterCommit = useRef(false);

  /** Reads the cap. Returns what it read, or undefined when the read threw or a newer read took over. */
  const readPolicy = useCallback(async (): Promise<LoginPolicy | null | undefined> => {
    const g = ++gen.current;
    try {
      // The same store the engine reads, so a cap it wrote but the database has not confirmed shows too.
      const p = await appPolicyStore(db).getLoginPolicy(loginId);
      if (g !== gen.current) return undefined;
      setPolicy(p);
      return p;
    } catch {
      // The engine still applies the real cap; the radios stay as saved.
      return undefined;
    }
  }, [db, loginId]);
  useEffect(() => {
    // The cap lives in Supabase: the external system this effect reads.
    void readPolicy();
  }, [readPolicy]);

  const cap = policy?.modeCap ?? null;
  const capped = offered.length > 1 && cap !== null && rank(cap) < rank(offered[offered.length - 1]);
  useEffect(() => {
    // After the render that removed the notice, not after the await: until then the checked radio
    // may still be paused, and the button that had focus is about to go.
    if (!focusAfterCommit.current || capped) return;
    focusAfterCommit.current = false;
    groupRef.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
  }, [capped]);

  if (offered.length < 2) return null;

  const isPaused = (m: LoginMode) => capped && rank(m) > rank(cap);
  const current: LoginMode = queued.current ?? pending ?? saved;
  // A saved mode the provider no longer offers reads as its highest offer, as the engine lowers it.
  const shown: LoginMode = offered.includes(current) ? current : offered[offered.length - 1];
  // A cap with no security prompt on record is one the store could not vouch for (it could not be
  // read), so its cool-off date is not real: offer Check again instead of a date.
  const known = policy?.lastSecurityPromptAt != null;
  /** A cap on a policy the store could not vouch for (no security prompt on record): its date is not real. */
  const unvouchedCap = (p: LoginPolicy | null | undefined) => p != null && p.modeCap !== null && p.lastSecurityPromptAt == null;

  const choose = async (value: string) => {
    const next = value as LoginMode;
    if (!offered.includes(next) || isPaused(next)) return;
    if (pending !== null) {
      // A save is in flight: keep the newest choice, shown checked, and save it when that one settles.
      queued.current = next;
      setPending(next);
      return;
    }
    if (next === saved) return;
    setPending(next);
    setError(null);
    setStatus(null);
    let target = next;
    let lastSaved: LoginMode = saved;
    for (;;) {
      const result = await setProviderLoginMode(db, loginId, target);
      if (!result.ok) {
        queued.current = null;
        setPending(null);
        setError(errorText(result.error));
        return;
      }
      lastSaved = target;
      const wanted = queued.current;
      queued.current = null;
      if (wanted === null || wanted === lastSaved) break;
      target = wanted;
    }
    setSaved(lastSaved);
    setPending(null);
    setStatus(t('accounts.loginMode.saved', { mode: t(NAME[lastSaved]) }));
  };

  const raise = async () => {
    if (raising) return;
    setRaising(true);
    setError(null);
    setStatus(null);
    try {
      const r = await raiseLoginModeCap(appPolicyStore(db), loginId, now());
      if (r.ok) {
        // The notice with this button goes away: focus moves to the choice it unlocked.
        focusAfterCommit.current = true;
        await readPolicy();
        setStatus(t('accounts.loginMode.raised', { mode: t(NAME[shown]) }));
      } else {
        // Refused: read the cap again rather than trust the date, which a failed read makes up.
        // A real cool-off shows from the policy read; an unreadable one falls to Check again.
        const fresh = await readPolicy();
        if (fresh === undefined || unvouchedCap(fresh)) setError(t('accounts.loginMode.checkFailed'));
      }
    } catch {
      setError(t('accounts.loginMode.saveFailed'));
    } finally {
      setRaising(false);
    }
  };

  const checkAgain = async () => {
    setError(null);
    setStatus(null);
    focusAfterCommit.current = true;
    const fresh = await readPolicy();
    if (fresh === undefined || unvouchedCap(fresh)) {
      focusAfterCommit.current = false;
      setError(t('accounts.loginMode.checkFailed'));
    } else if (fresh && fresh.modeCap !== null) {
      focusAfterCommit.current = false;
      setStatus(t('accounts.loginMode.checkedPaused'));
    } else {
      setStatus(t('accounts.loginMode.checkedClear'));
    }
  };

  const blockedUntil = known ? (policy?.raiseBlockedUntil ?? null) : null;
  const coolOffEnd = blockedUntil !== null && blockedUntil > now() ? blockedUntil : null;
  const unvouched = capped && !known && policy?.raiseBlockedUntil != null && policy.raiseBlockedUntil > now();
  const titleId = `${base}-title`;
  const noticeId = `${base}-notice`;
  const errorId = `${base}-error`;
  const described = [capped ? noticeId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className="space-y-2 border-t border-border pt-3" data-testid={`login-mode-${loginId}`}>
      {/* The group's label: the visible title, with the login's name for a screen reader only. */}
      <p id={titleId} className="text-sm font-medium">
        <span aria-hidden>{t('accounts.loginMode.title')}</span>
        <span className="sr-only">{t('accounts.loginMode.groupName', { login: loginName })}</span>
      </p>
      <div ref={groupRef}>
      <RadioGroup
        value={shown}
        onValueChange={(v) => void choose(v)}
        aria-labelledby={titleId}
        aria-describedby={described}
        aria-busy={pending !== null || undefined}
        className="grid gap-2 sm:grid-cols-3"
      >
        {offered.map((m) => {
          const id = `${base}-${m}`;
          const paused = isPaused(m);
          return (
            <label
              key={m}
              htmlFor={id}
              className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[[aria-disabled=true]]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              {/* Paused, not disabled: a disabled checked radio takes the whole group out of the Tab order. choose() refuses it. */}
              <RadioGroupItem id={id} value={m} aria-disabled={paused || undefined} aria-labelledby={`${id}-name`} aria-describedby={`${id}-body`} className="mt-0.5" />
              <span className="min-w-0">
                <span id={`${id}-name`} className={paused && shown !== m ? 'block text-sm font-medium text-muted-foreground' : 'block text-sm font-medium'}>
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
      {provider.id === 'hdfc' ? <p className="text-xs text-muted-foreground">{t('accounts.loginMode.hdfcNote')}</p> : null}
      {capped ? (
        <div className="space-y-2 rounded-md border border-border bg-muted/40 p-2.5 text-sm" data-testid={`login-mode-cap-${loginId}`}>
          <p id={noticeId}>
            {known && policy?.lastSecurityPromptAt != null
              ? t('accounts.loginMode.paused', { date: day(policy.lastSecurityPromptAt) })
              : t('accounts.loginMode.pausedNoDate')}
          </p>
          {unvouched ? (
            <Button size="sm" variant="outline" onClick={() => void checkAgain()} aria-label={t('accounts.loginMode.checkAgainAria', { login: loginName })}>
              {t('accounts.loginMode.checkAgain')}
            </Button>
          ) : coolOffEnd === null ? (
            <Button size="sm" variant="outline" onClick={() => void raise()} disabled={raising} aria-label={t('accounts.loginMode.raiseAria', { login: loginName })}>
              {t('accounts.loginMode.raise')}
            </Button>
          ) : (
            <p className="text-muted-foreground">{t('accounts.loginMode.coolOff', { date: day(coolOffEnd) })}</p>
          )}
        </div>
      ) : null}
      <p role="status" className="text-xs text-muted-foreground empty:sr-only">
        {status}
      </p>
      <FormError id={errorId} text={error} />
    </div>
  );
}
