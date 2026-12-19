'use client';

/**
 * The rate part of typing US stocks in dollars, shared by Settings and Refresh balances. The app
 * gets the ECB rate for the value's day and shows it with its date and the rupees. When it cannot,
 * the person picks the last rate the app has, shown with its date, or types one. The app never
 * picks a rate on its own without showing it.
 */
import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { Money } from '@/components/money';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isDate } from '@/lib/db/dates';
import { getUsdInrRate, type UsdInrResult } from '@/lib/fx/rate-source';
import { formatRate, inputToRateMicros, usdToPaise } from '@/lib/fx/usd';
import { t } from '@/lib/i18n';

export interface Rate {
  rateMicros: number;
  rateDate: string;
}

export type RateState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ok'; rate: Rate } | { kind: 'none' } | { kind: 'failed'; offline: boolean };

export type RateMode = 'last' | 'typed';

/** A fetched rate is kept this long, so a dialog, Refresh and Home share one request. */
const CACHE_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; result: Promise<UsdInrResult> }>();

/** The ECB rate for `day`, fetched at most once an hour. A failure is not kept, so Try again asks again. */
export function cachedUsdInrRate(day: string): Promise<UsdInrResult> {
  const hit = cache.get(day);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  const result = getUsdInrRate(day).then((r) => {
    if (r.kind === 'failed') cache.delete(day);
    return r;
  });
  cache.set(day, { at: Date.now(), result });
  return result;
}

/** Tests only: forget every fetched rate. */
export function clearUsdRateCache() {
  cache.clear();
}

function toState(r: UsdInrResult): RateState {
  if (r.kind === 'ok') return { kind: 'ok', rate: { rateMicros: r.rate.rateMicros, rateDate: r.rate.rateDate } };
  if (r.kind === 'none') return { kind: 'none' };
  return { kind: 'failed', offline: r.reason === 'network' || r.reason === 'timeout' };
}

/** The ECB rate for `day` (YYYY-MM-DD), or idle when there is no day to look up. */
export function useUsdRate(day: string | null): { state: RateState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; state: RateState } | null>(null);
  const key = day && isDate(day) ? `${day}#${attempt}` : null;
  useEffect(() => {
    if (!key) return;
    let live = true;
    void cachedUsdInrRate(key.slice(0, 10)).then(
      (r) => live && setResult({ key, state: toState(r) }),
      () => live && setResult({ key, state: { kind: 'failed', offline: false } }),
    );
    return () => {
      live = false;
    };
  }, [key]);
  const state: RateState = !key ? { kind: 'idle' } : result?.key === key ? result.state : { kind: 'loading' };
  return { state, retry: () => setAttempt((a) => a + 1) };
}

export type RateChoice = { rate: Rate } | { error: 'loading' | 'pick' | 'typed' };

/**
 * The rate a dollar value is saved with: the ECB rate when the app has it, else the one the person
 * picked. A typed rate counts for the value's own day.
 */
export function chosenRate(state: RateState, mode: RateMode | null, typedRate: string, lastKnown: Rate | null, day: string): RateChoice {
  if (state.kind === 'ok') return { rate: state.rate };
  if (state.kind === 'loading' || state.kind === 'idle') return { error: 'loading' };
  const pick = mode ?? (lastKnown ? 'last' : 'typed');
  if (pick === 'last') return lastKnown ? { rate: lastKnown } : { error: 'pick' };
  const micros = inputToRateMicros(typedRate);
  return micros === null ? { error: 'typed' } : { rate: { rateMicros: micros, rateDate: day } };
}

/** The state a dollar entry keeps for its rate. */
export function useUsdEntry(day: string | null, lastKnown: Rate | null) {
  const { state, retry } = useUsdRate(day);
  const [mode, setMode] = useState<RateMode | null>(null);
  const [typedRate, setTypedRate] = useState('');
  return {
    state,
    retry,
    mode: mode ?? (lastKnown ? 'last' : 'typed'),
    setMode,
    typedRate,
    setTypedRate,
    lastKnown,
    resolve: (d: string) => chosenRate(state, mode, typedRate, lastKnown, d),
  };
}

export type UsdEntry = ReturnType<typeof useUsdEntry>;

/**
 * True when nothing useful has the focus: the page itself, or a dialog frame. A control that
 * the person moved to keeps the focus.
 */
export function focusWasLost(): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  return !active.matches('input, textarea, select, button, a[href], [contenteditable="true"]');
}

function dayText(date: string): string {
  return format(new Date(`${date}T00:00:00`), 'd MMM yyyy');
}

/** The rate with its date, and the rupees for the typed dollars, or the choice when there is no rate. */
export function UsdRateBlock({
  idBase,
  day,
  cents,
  entry,
  invalid,
  disabled,
  errorId = `${idBase}-error`,
  onEdit,
}: {
  idBase: string;
  day: string;
  /** The dollars typed so far, or null when the box does not hold an amount yet. */
  cents: number | null;
  entry: UsdEntry;
  /** True when the error message is about the typed rate or the missing pick. */
  invalid: boolean;
  disabled: boolean;
  /** The id of the element that shows the form's error, for aria-describedby. */
  errorId?: string;
  /** Called when the person changes the rate choice or the typed rate, so a stale error can go. */
  onEdit?: () => void;
}) {
  const { state } = entry;
  const tryAgainRef = useRef<HTMLButtonElement>(null);
  const retried = useRef(false);
  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Try again is replaced by the loading line while it asks, which drops the focus. Put it
    // back when the answer comes, unless the person has moved on to another control.
    if (!retried.current || state.kind === 'loading') return;
    retried.current = false;
    if (!focusWasLost()) return;
    if (state.kind === 'failed') tryAgainRef.current?.focus();
    else if (state.kind === 'ok') statusRef.current?.focus();
    else if (state.kind === 'none') document.querySelector<HTMLInputElement>(`input[name="${idBase}-ratechoice"]`)?.focus();
  }, [state.kind, idBase]);
  if (state.kind === 'idle') return null;
  const rupees = (rate: Rate | null) => {
    const paise = rate && cents !== null ? usdToPaise(cents, rate.rateMicros) : null;
    return paise === null ? null : (
      <p>
        {t('fx.inRupees')} <Money paise={paise} exact className="text-base font-semibold" />
      </p>
    );
  };
  const ok = state.kind === 'ok' ? state.rate : null;
  // One region stays in the page from loading to the answer, so a screen reader reads the change.
  const status = (
    <div
      ref={statusRef}
      tabIndex={-1}
      role="status"
      // Only the changed line is read, not the whole rate again on every typed digit.
      aria-atomic="false"
      className={state.kind === 'failed' || state.kind === 'none' ? 'sr-only' : 'space-y-1 rounded-md bg-muted px-3 py-2.5 text-sm outline-none'}
      data-testid={ok ? 'usd-rate' : undefined}
    >
      {state.kind === 'loading' ? <p className="text-muted-foreground">{t('fx.loading')}</p> : null}
      {ok ? (
        <>
          <p>{t('fx.rate', { rate: formatRate(ok.rateMicros), date: dayText(ok.rateDate) })}</p>
          {ok.rateDate < day ? <p className="text-muted-foreground">{t('fx.rateEarlier', { date: dayText(day) })}</p> : null}
          {rupees(ok)}
        </>
      ) : null}
    </div>
  );
  if (state.kind !== 'failed' && state.kind !== 'none') return status;
  const choice = chosenRate(state, entry.mode, entry.typedRate, entry.lastKnown, day);
  const rateId = `${idBase}-rate`;
  const radio =
    'flex min-h-11 cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';
  const pick = (mode: RateMode) => {
    entry.setMode(mode);
    onEdit?.();
  };
  return (
    <>
      {status}
      <div className="space-y-2 rounded-md border border-destructive-text/60 px-3 py-2.5 text-sm" data-testid="usd-rate">
        <p role="alert" className="font-medium text-destructive-text">
          {state.kind === 'none' ? t('fx.none') : state.offline ? t('fx.failedOffline') : t('fx.failed')}
        </p>
        <fieldset className="space-y-2" disabled={disabled} aria-describedby={invalid && entry.mode === 'last' ? errorId : undefined}>
          <legend className="sr-only">{t('fx.choose')}</legend>
          {entry.lastKnown ? (
            <label className={radio}>
              <input
                type="radio"
                name={`${idBase}-ratechoice`}
                checked={entry.mode === 'last'}
                onChange={() => pick('last')}
                className="mt-0.5 h-4 w-4 accent-[hsl(var(--brand))]"
              />
              <span>{t('fx.useLast', { rate: formatRate(entry.lastKnown.rateMicros), date: dayText(entry.lastKnown.rateDate) })}</span>
            </label>
          ) : null}
          <label className={radio}>
            <input
              type="radio"
              name={`${idBase}-ratechoice`}
              checked={entry.mode === 'typed'}
              onChange={() => pick('typed')}
              className="mt-0.5 h-4 w-4 accent-[hsl(var(--brand))]"
            />
            <span>{t('fx.typeRate')}</span>
          </label>
        </fieldset>
        {entry.mode === 'typed' ? (
          <div className="space-y-1.5">
            <Label htmlFor={rateId}>{t('fx.rateLabel')}</Label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
                ₹
              </span>
              <Input
                id={rateId}
                inputMode="decimal"
                autoComplete="off"
                className={invalid ? 'h-11 border-2 border-destructive-text pl-7' : 'h-11 pl-7'}
                value={entry.typedRate}
                readOnly={disabled}
                aria-invalid={invalid ? true : undefined}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(e) => {
                  entry.setTypedRate(e.target.value);
                  onEdit?.();
                }}
              />
            </div>
          </div>
        ) : null}
        {'rate' in choice ? rupees(choice.rate) : null}
        {state.kind === 'failed' ? (
          <Button
            ref={tryAgainRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              retried.current = true;
              entry.retry();
            }}
            disabled={disabled}
          >
            {t('fx.tryAgain')}
          </Button>
        ) : null}
      </div>
    </>
  );
}
