'use client';

import { MASKED_BALANCE, MASKED_BALANCE_COMPACT, useBalanceVisibility } from '@/components/balance-visibility';
import { formatUsd } from '@/lib/fx/usd';
import { formatInr, formatInrExact } from '@/lib/money';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * Every amount on screen goes through here. While balances are hidden it
 * shows "₹ ••••••" and a screen reader hears "Hidden". The amount itself is
 * not in the page at all then.
 */
export function Money({
  paise,
  className,
  compact = false,
  exact = false,
}: {
  paise: number;
  className?: string;
  compact?: boolean;
  /** Show paise too, as ₹2,85,410.40. */
  exact?: boolean;
}) {
  const { balancesVisible } = useBalanceVisibility();
  if (!balancesVisible) {
    return (
      <span className={cn('tracking-wider', className)}>
        <span aria-hidden="true">{compact ? MASKED_BALANCE_COMPACT : MASKED_BALANCE}</span>
        <span className="sr-only">{t('common.hidden')}</span>
      </span>
    );
  }
  return <span className={cn('tabular-nums', className)}>{exact ? formatInrExact(paise) : formatInr(paise)}</span>;
}

/** What a hidden dollar amount shows. */
export const MASKED_USD = '$ ••••••';

/**
 * A dollar amount, hidden with the balances: while they are hidden it shows
 * "$ ••••••", a screen reader hears "Hidden", and the amount is not in the
 * page at all.
 */
export function Usd({ cents, className }: { cents: number; className?: string }) {
  const { balancesVisible } = useBalanceVisibility();
  if (!balancesVisible) {
    return (
      <span className={cn('tracking-wider', className)}>
        <span aria-hidden="true">{MASKED_USD}</span>
        <span className="sr-only">{t('common.hidden')}</span>
      </span>
    );
  }
  return <span className={cn('tabular-nums', className)}>{formatUsd(cents)}</span>;
}
