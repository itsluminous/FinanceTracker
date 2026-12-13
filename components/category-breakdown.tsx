'use client';

import { useBalanceVisibility, MASKED_BALANCE_COMPACT } from '@/components/balance-visibility';
import { Money } from '@/components/money';
import type { CategoryShare } from '@/lib/home-data';
import { topSlices } from '@/lib/home-data';
import { t, type MessageKey } from '@/lib/i18n';
import { formatInrCompact, percentOf } from '@/lib/money';
import { cn } from '@/lib/utils';

/** Brand tints, largest slice first. Each slice also has its name and percent in text. */
const TINTS = [1, 0.78, 0.62, 0.5, 0.4, 0.32, 0.25, 0.18];

export function categoryName(category: CategoryShare['category'] | 'other'): string {
  return t(`category.${category}` as MessageKey);
}

/** The category ring with its legend (Look 2). Amounts, percents and slice sizes all hide while balances are hidden. */
export function CategoryBreakdown({ shares, className }: { shares: readonly CategoryShare[]; className?: string }) {
  const { balancesVisible } = useBalanceVisibility();
  const { slices, otherPaise } = topSlices(shares);
  const rows: { key: string; label: string; paise: number }[] = slices.map((s) => ({
    key: s.category,
    label: categoryName(s.category),
    paise: s.totalPaise,
  }));
  if (otherPaise > 0) rows.push({ key: 'other', label: categoryName('other'), paise: otherPaise });
  const total = rows.reduce((sum, r) => sum + r.paise, 0);

  if (rows.length === 0) {
    return (
      <section className={cn('rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:px-6', className)}>
        <h2 className="text-base font-semibold">{t('home.categories')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t('home.categoriesEmpty')}</p>
      </section>
    );
  }

  const r = 60;
  const c = 2 * Math.PI * r;
  // Where each slice starts along the ring.
  const starts = rows.map((_, i) => rows.slice(0, i).reduce((sum, row) => sum + (row.paise / total) * c, 0));
  const gap = rows.length > 1 ? 2 : 0;
  // Shares are hidden with the amounts (fail closed), so the ring is drawn whole while hidden.
  const ringLabel = balancesVisible
    ? t('ring.label', { category: rows[0].label, percent: String(percentOf(rows[0].paise, total)) })
    : t('ring.labelHidden', { category: rows[0].label });

  return (
    <section
      className={cn(
        'grid gap-x-8 gap-y-3 rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:grid-cols-[180px_1fr] lg:px-6',
        className,
      )}
      aria-labelledby="categories-title"
    >
      <h2 id="categories-title" className="text-base font-semibold lg:col-start-2 lg:row-start-1 lg:self-end">
        {t('home.categories')}
      </h2>
      <div className="flex justify-center lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <svg viewBox="0 0 160 160" width={170} height={170} role="img" aria-label={ringLabel}>
          {!balancesVisible && (
            <circle cx="80" cy="80" r={r} fill="none" stroke="hsl(var(--brand) / 0.25)" strokeWidth="22" />
          )}
          {balancesVisible && rows.map((row, i) => {
            const len = (row.paise / total) * c;
            return (
              <circle
                key={row.key}
                cx="80"
                cy="80"
                r={r}
                fill="none"
                stroke={`hsl(var(--brand) / ${TINTS[i] ?? 0.15})`}
                strokeWidth="22"
                strokeDasharray={`${Math.max(len - gap, 0)} ${c}`}
                strokeDashoffset={-starts[i]}
                transform="rotate(-90 80 80)"
              />
            );
          })}
          <text x="80" y="76" textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
            {t('ring.kinds', { count: String(shares.length) })}
          </text>
          <text x="80" y="94" textAnchor="middle" fontSize="15" fontWeight="700" fill="hsl(var(--foreground))">
            {balancesVisible ? formatInrCompact(total) : MASKED_BALANCE_COMPACT}
          </text>
        </svg>
      </div>
      <div className="lg:col-start-2">
        <ul>
          {rows.map((row, i) => (
            <li key={row.key} className="flex items-center gap-3 border-b border-border py-2 text-sm last:border-b-0">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                style={{ background: `hsl(var(--brand) / ${TINTS[i] ?? 0.15})` }}
                aria-hidden="true"
              />
              <span className="flex-1">{row.label}</span>
              <Money paise={row.paise} className="font-semibold" />
              <span className="w-10 text-right text-xs text-muted-foreground">
                {balancesVisible ? `${percentOf(row.paise, total)}%` : MASKED_BALANCE_COMPACT}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
