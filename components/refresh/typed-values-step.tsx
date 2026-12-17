'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Keyboard } from 'lucide-react';
import { Money } from '@/components/money';
import { dayText, typedAccountName } from '@/components/settings/typed-accounts-section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { localToday } from '@/lib/db/dates';
import { dueTypedAccounts, listMyTypedAccounts, saveMyTypedValues, type TypedAccount } from '@/lib/db/typed-accounts';
import type { Db } from '@/lib/db/types';
import { inputToPaise } from '@/lib/money';
import { rt as t } from '@/lib/refresh-ui/i18n';
import { notifyValuesChanged } from '@/lib/values-changed';

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  /** The person has no typed accounts. Nothing is shown. */
  | { kind: 'none' }
  | { kind: 'upToDate' }
  | { kind: 'asking'; due: TypedAccount[]; index: number; saved: number }
  | { kind: 'done'; saved: number };

export interface TypedValuesStepProps {
  db: Db;
  userId: string;
  /** Today, as YYYY-MM-DD. Tests pin it. */
  today?: string;
}

/**
 * The typing part of Refresh balances: after the app reads what it can, it asks for each typed
 * account whose value is a week old or more, one at a time. Next saves that one balance for today
 * at once, so stopping halfway loses nothing. Skip keeps the last value.
 */
export function TypedValuesStep({ db, userId, today = localToday() }: TypedValuesStepProps) {
  const base = useId();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null) as RefObject<HTMLInputElement>;
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const result = await listMyTypedAccounts(db, userId);
    if (!result.ok) return setState({ kind: 'error' });
    if (result.value.length === 0) return setState({ kind: 'none' });
    const due = dueTypedAccounts(result.value, today);
    setState(due.length === 0 ? { kind: 'upToDate' } : { kind: 'asking', due, index: 0, saved: 0 });
  }, [db, userId, today]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    void load();
  }, [load]);

  const step = state.kind === 'asking' ? state.index : -1;
  useEffect(() => {
    // Each new account puts the focus in its box, so the next balance can be typed at once.
    if (step > 0) inputRef.current?.focus();
  }, [step]);
  const finished = state.kind === 'done';
  useEffect(() => {
    if (finished) headingRef.current?.focus();
  }, [finished]);

  const advance = (savedOne: boolean) => {
    if (state.kind !== 'asking') return;
    const saved = state.saved + (savedOne ? 1 : 0);
    setValue('');
    setError(null);
    if (state.index + 1 >= state.due.length) setState({ kind: 'done', saved });
    else setState({ ...state, index: state.index + 1, saved });
  };

  const next = async (e: FormEvent) => {
    e.preventDefault();
    if (state.kind !== 'asking' || busy) return;
    const paise = inputToPaise(value);
    if (value.trim() === '' || paise === null) {
      setError(t('refresh.typed.badValue'));
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await saveMyTypedValues(db, userId, today, [{ holdingId: state.due[state.index].id, valuePaise: paise }], today);
      if (!result.ok) {
        setError(t('refresh.typed.saveFailed'));
        // Next was disabled while saving, which drops focus. Put it back on the field.
        inputRef.current?.focus();
        return;
      }
      notifyValuesChanged();
      advance(true);
    } finally {
      setBusy(false);
    }
  };

  if (state.kind === 'none') return null;

  return (
    <section aria-labelledby={`${base}-title`} className="space-y-3 rounded-lg border border-border bg-background p-4" data-testid="typed-step">
      <h3 id={`${base}-title`} ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold outline-none">
        <Keyboard className="h-4 w-4" aria-hidden />
        {t('refresh.typed.title')}
      </h3>
      {state.kind === 'loading' ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('refresh.loading')}
        </p>
      ) : state.kind === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive-text">
            {t('refresh.typed.loadFailed')}
          </p>
          <Button type="button" variant="outline" onClick={() => void load()}>
            {t('refresh.typed.tryAgain')}
          </Button>
        </div>
      ) : state.kind === 'upToDate' ? (
        <p className="text-sm text-muted-foreground">{t('refresh.typed.upToDate')}</p>
      ) : state.kind === 'done' ? (
        <p role="status" className="text-sm">
          {state.saved > 0 ? t('refresh.typed.done', { count: state.saved }) : t('refresh.typed.doneNone')}
        </p>
      ) : (
        <AskOne
          idBase={base}
          account={state.due[state.index]}
          position={t('refresh.typed.position', { n: state.index + 1, total: state.due.length })}
          first={state.index === 0}
          value={value}
          onValue={(v) => {
            setValue(v);
            if (error) setError(null);
          }}
          error={error}
          busy={busy}
          inputRef={inputRef}
          onSubmit={next}
          onSkip={() => advance(false)}
        />
      )}
    </section>
  );
}

function AskOne({
  idBase,
  account,
  position,
  first,
  value,
  onValue,
  error,
  busy,
  inputRef,
  onSubmit,
  onSkip,
}: {
  idBase: string;
  account: TypedAccount;
  position: string;
  first: boolean;
  value: string;
  onValue: (v: string) => void;
  error: string | null;
  busy: boolean;
  inputRef: RefObject<HTMLInputElement>;
  onSubmit: (e: FormEvent) => void;
  onSkip: () => void;
}) {
  const inputId = `${idBase}-value`;
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate aria-label={typedAccountName(account)}>
      {first ? <p className="text-sm text-muted-foreground">{t('refresh.typed.intro')}</p> : null}
      <p className="text-xs font-medium text-muted-foreground" aria-live="polite">
        {position}
      </p>
      <div className="space-y-1">
        <p className="font-semibold leading-tight">{typedAccountName(account)}</p>
        <p className="text-sm text-muted-foreground">
          {account.lastPaise !== null && account.lastDate !== null ? (
            <>
              {t('refresh.typed.lastValue')} <Money paise={account.lastPaise} className="font-medium text-foreground" /> {t('refresh.typed.onDate', { date: dayText(account.lastDate) })}
            </>
          ) : (
            t('refresh.typed.noValue')
          )}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={inputId}>
          {t('refresh.typed.today')}
          <span className="sr-only"> {t('common.inRupees')}</span>
        </Label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
            ₹
          </span>
          <Input
            id={inputId}
            ref={inputRef}
            inputMode="decimal"
            autoComplete="off"
            className={error ? 'h-11 border-2 border-destructive-text pl-7' : 'h-11 pl-7'}
            value={value}
            readOnly={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${inputId}-error ${inputId}-note` : `${inputId}-note`}
            onChange={(e) => onValue(e.target.value)}
          />
        </div>
        {error ? (
          <p id={`${inputId}-error`} role="alert" className="text-sm font-medium text-destructive-text">
            {error}
          </p>
        ) : null}
        <p id={`${inputId}-note`} className="text-xs text-muted-foreground">
          {t('refresh.typed.skipNote')}
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={onSkip} disabled={busy}>
          {t('refresh.typed.skip')}
        </Button>
        <Button type="submit" className="h-11 flex-1" disabled={busy}>
          {busy ? t('refresh.typed.saving') : t('refresh.typed.next')}
        </Button>
      </div>
    </form>
  );
}
