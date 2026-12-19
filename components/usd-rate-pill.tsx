'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { format } from 'date-fns';
import { RefreshCw } from 'lucide-react';
import { useSession } from '@/components/auth-handler';
import { cachedUsdInrRate, focusWasLost } from '@/components/fx/usd-entry';
import { localToday } from '@/lib/db/dates';
import { formatRate } from '@/lib/fx/usd';
import { listMyTypedAccounts, oldUsdRateDate, refreshMyUsdRates } from '@/lib/db/typed-accounts';
import { t } from '@/lib/i18n';
import { notifyValuesChanged } from '@/lib/values-changed';

type PillState =
  | { kind: 'hidden' }
  | { kind: 'old'; date: string; failed: boolean }
  /** shown is false for the first, automatic try, which shows nothing while it runs. */
  | { kind: 'updating'; date: string; shown: boolean }
  /** After a tap on Update rate worked: says which rate the US stocks use now. */
  | { kind: 'done'; rateMicros: number; rateDate: string };

/**
 * On Home, for the signed-in person's own US stocks typed in dollars. When the newest rate of any
 * of them is three months old or more, the app first updates the rate on its own. Only when that
 * fails does a small pill say how old the rate is and offer to update it. It shows nothing
 * otherwise, and nothing for other members' accounts.
 */
export function UsdRatePill({ today = localToday() }: { today?: string }) {
  const { db, user } = useSession();
  const [state, setState] = useState<PillState>({ kind: 'hidden' });
  const started = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  const statusId = useId();

  const update = useCallback(
    async (date: string, fromPill: boolean) => {
      if (!db || !user) return;
      setState({ kind: 'updating', date, shown: fromPill });
      const result = await refreshMyUsdRates(db, user.id, cachedUsdInrRate, today);
      if (result.kind === 'updated') {
        // The quiet first try leaves nothing behind. A tap says it worked, where the pill was.
        setState(fromPill ? { kind: 'done', rateMicros: result.rateMicros, rateDate: result.rateDate } : { kind: 'hidden' });
        notifyValuesChanged();
        return;
      }
      // The service answered with the same old rate, or could not answer: say how old it is.
      setState(result.kind === 'none' ? { kind: 'hidden' } : { kind: 'old', date, failed: fromPill });
    },
    [db, user, today],
  );

  useEffect(() => {
    if (!db || !user || started.current) return;
    started.current = true;
    void listMyTypedAccounts(db, user.id).then((list) => {
      const old = list.ok ? oldUsdRateDate(list.value, today) : null;
      if (old) void update(old, false);
    });
  }, [db, user, today, update]);

  const failedAfterTap = state.kind === 'old' && state.failed;
  const done = state.kind === 'done';
  useEffect(() => {
    // The button is disabled while it updates, which drops the focus. Put it back when that
    // fails, or on the message that replaces the pill when it works.
    if (!focusWasLost()) return;
    if (failedAfterTap) buttonRef.current?.focus();
    else if (done) doneRef.current?.focus();
  }, [failedAfterTap, done]);

  if (state.kind === 'hidden' || (state.kind === 'updating' && !state.shown)) return null;
  if (state.kind === 'done') {
    return (
      <p ref={doneRef} tabIndex={-1} role="status" className="mt-3 text-xs text-muted-foreground outline-none" data-testid="usd-rate-updated">
        {t('home.fx.updated', { rate: formatRate(state.rateMicros), date: format(new Date(`${state.rateDate}T00:00:00`), 'd MMM yyyy') })}
      </p>
    );
  }
  const dateText = format(new Date(`${state.date}T00:00:00`), 'd MMM yyyy');
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full border border-border bg-muted px-3 py-1.5 text-xs" data-testid="usd-rate-pill">
      <span>{t('home.fx.old', { date: dateText })}</span>
      <button
        ref={buttonRef}
        type="button"
        className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        onClick={() => void update(state.date, true)}
        disabled={state.kind === 'updating'}
        aria-describedby={failedAfterTap ? statusId : undefined}
      >
        <RefreshCw className={state.kind === 'updating' ? 'h-3.5 w-3.5 animate-spin motion-reduce:animate-none' : 'h-3.5 w-3.5'} aria-hidden="true" />
        {state.kind === 'updating' ? t('home.fx.updating') : t('home.fx.update')}
      </button>
      {/* Kept in the page while empty (sr-only, never display: none) so the failure is read out. */}
      <span id={statusId} role="status" className="basis-full text-destructive-text empty:sr-only">
        {state.kind === 'old' && state.failed ? t('home.fx.failed') : null}
      </span>
    </div>
  );
}
