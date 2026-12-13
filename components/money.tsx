'use client';

import { MASKED_BALANCE, MASKED_BALANCE_COMPACT, useBalanceVisibility } from '@/components/balance-visibility';
import { formatInr } from '@/lib/money';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * Every amount on screen goes through here. While balances are hidden it
 * shows "₹ ••••••" and a screen reader hears "Hidden". The amount itself is
 * not in the page at all then.
 */
export function Money({ paise, className, compact = false }: { paise: number; className?: string; compact?: boolean }) {
  const { balancesVisible } = useBalanceVisibility();
  if (!balancesVisible) {
    return (
      <span className={cn('tracking-wider', className)}>
        <span aria-hidden="true">{compact ? MASKED_BALANCE_COMPACT : MASKED_BALANCE}</span>
        <span className="sr-only">{t('common.hidden')}</span>
      </span>
    );
  }
  return <span className={cn('tabular-nums', className)}>{formatInr(paise)}</span>;
}
