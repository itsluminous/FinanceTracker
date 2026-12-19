'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { format } from 'date-fns';
import { Keyboard } from 'lucide-react';
import { UsdRateBlock, cachedUsdInrRate, useUsdEntry } from '@/components/fx/usd-entry';
import { Money, Usd } from '@/components/money';
import { checkUsdValue, dayText, typedAccountName } from '@/components/settings/typed-accounts-section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { localToday } from '@/lib/db/dates';
import {
  dueTypedAccounts,
  isUsdAccount,
  lastKnownRate,
  listMyTypedAccounts,
  refreshMyUsdRates,
  saveMyTypedValues,
  type TypedAccount,
  type TypedValueItem,
  type UsdRateRefresh,
} from '@/lib/db/typed-accounts';
import type { Db } from '@/lib/db/types';
import { formatRate, inputToCents } from '@/lib/fx/usd';
import { inputToPaise } from '@/lib/money';
import { rt as t } from '@/lib/refresh-ui/i18n';
import { notifyValuesChanged } from '@/lib/values-changed';

/** An error and the part of the form it is about. Null is about the form as a whole. */
type StepError = { text: string; field: 'value' | 'rate' | null };

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  /** The person has no typed accounts. Nothing is shown. */
  | { kind: 'none' }
  | { kind: 'upToDate' }
  | { kind: 'asking'; due: TypedAccount[]; all: TypedAccount[]; index: number; saved: number }
  | { kind: 'done'; saved: number };

type RateStatus = { kind: 'idle' } | { kind: 'updating' } | { kind: 'result'; result: UsdRateRefresh };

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
 *
 * First it updates the dollar rate of every US stocks account saved in dollars (refreshMyUsdRates)
 * and says what it did. It waits for that before asking, so a value typed today is never
 * overwritten by the update.
 */
export function TypedValuesStep({ db, userId, today = localToday() }: TypedValuesStepProps) {
  const base = useId();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<StepError | null>(null);
  const [rates, setRates] = useState<RateStatus>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null) as RefObject<HTMLInputElement>;
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    let result = await listMyTypedAccounts(db, userId);
    if (!result.ok) return setState({ kind: 'error' });
    if (result.value.length === 0) return setState({ kind: 'none' });
    if (result.value.some((a) => isUsdAccount(a) && a.lastUsd)) {
      setRates({ kind: 'updating' });
      const updated = await refreshMyUsdRates(db, userId, cachedUsdInrRate, today);
      setRates({ kind: 'result', result: updated });
      if (updated.kind === 'updated') {
        notifyValuesChanged();
        const again = await listMyTypedAccounts(db, userId);
        if (again.ok) result = again;
      }
    }
    const all = result.value;
    const due = dueTypedAccounts(all, today);
    setState(due.length === 0 ? { kind: 'upToDate' } : { kind: 'asking', due, all, index: 0, saved: 0 });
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

  const next = async (item: TypedValueItem | { error: string; field: StepError['field'] }) => {
    if (state.kind !== 'asking' || busy) return;
    if ('error' in item) {
      setError({ text: item.error, field: item.field });
      if (item.field === 'rate') {
        // The typed rate box, or the first rate choice when no box is open.
        (document.getElementById(`${base}-rate`) ?? document.querySelector<HTMLInputElement>(`input[name="${base}-ratechoice"]`))?.focus();
      } else {
        inputRef.current?.focus();
      }
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await saveMyTypedValues(db, userId, today, [item], today);
      if (!result.ok) {
        setError({ text: t('refresh.typed.saveFailed'), field: null });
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
      <RateLine status={rates} />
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
          key={state.due[state.index].id}
          idBase={base}
          account={state.due[state.index]}
          accounts={state.all}
          today={today}
          position={t('refresh.typed.position', { n: state.index + 1, total: state.due.length })}
          first={state.index === 0}
          value={value}
          onValue={(v) => {
            setValue(v);
            if (error) setError(null);
          }}
          onRateEdit={() => {
            if (error?.field === 'rate') setError(null);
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

function RateLine({ status }: { status: RateStatus }) {
  if (status.kind === 'idle') return null;
  const r = status.kind === 'result' ? status.result : null;
  const text =
    status.kind === 'updating'
      ? t('refresh.fx.updating')
      : r?.kind === 'updated'
        ? t('refresh.fx.updated', { count: r.count, rate: formatRate(r.rateMicros), date: day(r.rateDate) })
        : r?.kind === 'upToDate'
          ? r.rate
            ? t('refresh.fx.upToDate', { rate: formatRate(r.rate.rateMicros), date: day(r.rate.rateDate) })
            : t('refresh.fx.upToDateMixed')
          : r?.kind === 'failed'
            ? t('refresh.fx.failed')
            : null;
  if (!text) return null;
  return (
    <p role="status" className={r?.kind === 'failed' ? 'text-sm font-medium text-destructive-text' : 'text-sm text-muted-foreground'} data-testid="usd-rate-refresh">
      {text}
    </p>
  );
}

function day(date: string): string {
  return format(new Date(`${date}T00:00:00`), 'd MMM yyyy');
}

function AskOne({
  idBase,
  account,
  accounts,
  today,
  position,
  first,
  value,
  onValue,
  error,
  busy,
  inputRef,
  onSubmit,
  onSkip,
  onRateEdit,
}: {
  idBase: string;
  account: TypedAccount;
  /** All the caller's typed accounts, for the last rate the app has. */
  accounts: readonly TypedAccount[];
  today: string;
  position: string;
  first: boolean;
  value: string;
  onValue: (v: string) => void;
  error: StepError | null;
  busy: boolean;
  inputRef: RefObject<HTMLInputElement>;
  onSubmit: (item: TypedValueItem | { error: string; field: StepError['field'] }) => void;
  onSkip: () => void;
  onRateEdit: () => void;
}) {
  const inputId = `${idBase}-value`;
  const usd = isUsdAccount(account);
  const entry = useUsdEntry(usd ? today : null, lastKnownRate(accounts, today));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (usd) {
      const checked = checkUsdValue(value, today, today, entry);
      if ('error' in checked) return onSubmit({ error: checked.error, field: checked.field === 'rate' ? 'rate' : checked.field === null ? null : 'value' });
      return onSubmit({ holdingId: account.id, valuePaise: checked.paise, usd: checked.usd });
    }
    const paise = inputToPaise(value);
    onSubmit(value.trim() === '' || paise === null ? { error: t('refresh.typed.badValue'), field: 'value' } : { holdingId: account.id, valuePaise: paise });
  };
  const last = account.lastUsd;
  const errorId = `${inputId}-error`;
  const valueError = error?.field === 'value';
  const errorText = error ? (
    <p id={errorId} role="alert" className="text-sm font-medium text-destructive-text">
      {error.text}
    </p>
  ) : null;
  return (
    <form onSubmit={submit} className="space-y-3" noValidate aria-label={typedAccountName(account)}>
      {first ? <p className="text-sm text-muted-foreground">{t('refresh.typed.intro')}</p> : null}
      <p className="text-xs font-medium text-muted-foreground" aria-live="polite">
        {position}
      </p>
      <div className="space-y-1">
        <p className="font-semibold leading-tight">{typedAccountName(account)}</p>
        <p className="text-sm text-muted-foreground">
          {account.lastPaise !== null && account.lastDate !== null ? (
            last ? (
              <>
                {t('refresh.typed.lastValue')} <Usd cents={last.cents} className="font-medium text-foreground" /> (<Money paise={account.lastPaise} />){' '}
                {t('refresh.typed.onDate', { date: dayText(account.lastDate) })}
              </>
            ) : (
              <>
                {t('refresh.typed.lastValue')} <Money paise={account.lastPaise} className="font-medium text-foreground" /> {t('refresh.typed.onDate', { date: dayText(account.lastDate) })}
              </>
            )
          ) : (
            t('refresh.typed.noValue')
          )}
        </p>
        {last && account.lastTypedDate && account.lastTypedDate !== account.lastDate ? (
          <p className="text-sm text-muted-foreground">{t('refresh.typed.typedOn', { date: dayText(account.lastTypedDate) })}</p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={inputId}>
          {usd ? t('refresh.typed.todayUsd') : t('refresh.typed.today')}
          {usd ? null : <span className="sr-only"> {t('common.inRupees')}</span>}
        </Label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
            {usd ? '$' : '₹'}
          </span>
          <Input
            id={inputId}
            ref={inputRef}
            inputMode="decimal"
            autoComplete="off"
            className={valueError ? 'h-11 border-2 border-destructive-text pl-7' : 'h-11 pl-7'}
            value={value}
            readOnly={busy}
            aria-invalid={valueError ? true : undefined}
            aria-describedby={valueError ? `${errorId} ${inputId}-note` : `${inputId}-note`}
            onChange={(e) => onValue(e.target.value)}
          />
        </div>
        {valueError ? errorText : null}
        <p id={`${inputId}-note`} className="text-xs text-muted-foreground">
          {t('refresh.typed.skipNote')}
        </p>
      </div>
      {usd ? (
        <UsdRateBlock
          idBase={idBase}
          day={today}
          cents={inputToCents(value)}
          entry={entry}
          invalid={error?.field === 'rate'}
          disabled={busy}
          errorId={errorId}
          onEdit={onRateEdit}
        />
      ) : null}
      {error && !valueError ? errorText : null}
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
