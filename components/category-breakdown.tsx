'use client';

import * as React from 'react';
import { useBalanceVisibility, MASKED_BALANCE_COMPACT } from '@/components/balance-visibility';
import { Money } from '@/components/money';
import { categoryColor } from '@/lib/category-colors';
import type { CategoryShare } from '@/lib/home-data';
import { t, type MessageKey } from '@/lib/i18n';
import { formatInr, formatInrCompact, percentOf } from '@/lib/money';
import { cn } from '@/lib/utils';

export function categoryName(category: CategoryShare['category']): string {
  return t(`category.${category}` as MessageKey);
}

const CENTER = 80;
const OUTER = 71;
const INNER = 49;
/** The smallest arc a slice is drawn with, so a tiny category can still be seen and pointed at. */
const MIN_SWEEP = (3 * Math.PI) / 180;
/** The gap between slices, as an angle at the ring's middle. */
const GAP = 2 / ((OUTER + INNER) / 2);

/**
 * The angle each slice is drawn with. Slices under MIN_SWEEP are raised to it
 * and the rest share what is left in proportion. The percents in text stay exact.
 */
export function sliceSweeps(parts: readonly number[]): number[] {
  const total = parts.reduce((sum, p) => sum + p, 0);
  if (total <= 0 || parts.length === 0) return parts.map(() => 0);
  const full = 2 * Math.PI;
  if (parts.length * MIN_SWEEP >= full) return parts.map(() => full / parts.length);
  const raised = new Set<number>();
  for (;;) {
    const rest = parts.reduce((sum, p, i) => (raised.has(i) ? sum : sum + p), 0);
    const budget = full - raised.size * MIN_SWEEP;
    const sweeps = parts.map((p, i) => (raised.has(i) ? MIN_SWEEP : (p / rest) * budget));
    const under = sweeps.findIndex((s, i) => !raised.has(i) && s < MIN_SWEEP);
    if (under < 0) return sweeps;
    raised.add(under);
  }
}

const useBrowserLayoutEffect = typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function point(angle: number, radius: number): string {
  // Angle 0 is twelve o'clock, going clockwise.
  return `${(CENTER + radius * Math.sin(angle)).toFixed(3)} ${(CENTER - radius * Math.cos(angle)).toFixed(3)}`;
}

function arcPath(from: number, to: number): string {
  if (to - from >= 2 * Math.PI - 1e-9) {
    // A whole ring: two half arcs each way, with the hole cut out by the even-odd rule.
    return [
      `M ${point(0, OUTER)} A ${OUTER} ${OUTER} 0 1 1 ${point(Math.PI, OUTER)} A ${OUTER} ${OUTER} 0 1 1 ${point(0, OUTER)} Z`,
      `M ${point(0, INNER)} A ${INNER} ${INNER} 0 1 0 ${point(Math.PI, INNER)} A ${INNER} ${INNER} 0 1 0 ${point(0, INNER)} Z`,
    ].join(' ');
  }
  const large = to - from > Math.PI ? 1 : 0;
  return [
    `M ${point(from, OUTER)}`,
    `A ${OUTER} ${OUTER} 0 ${large} 1 ${point(to, OUTER)}`,
    `L ${point(to, INNER)}`,
    `A ${INNER} ${INNER} 0 ${large} 0 ${point(from, INNER)}`,
    'Z',
  ].join(' ');
}

interface Row {
  key: CategoryShare['category'];
  label: string;
  paise: number;
}

/**
 * The category ring with its legend (Look 2). Every category with value is its
 * own slice and legend row. Each slice has a tooltip with its name, amount and
 * percent on hover, tap and keyboard focus; the arrow keys move between slices.
 * While balances are hidden the ring keeps the same slices, and the tooltip
 * and slice labels show only the name and percent. No amount, masked amount or
 * total is put in them.
 */
export function CategoryBreakdown({ shares, className }: { shares: readonly CategoryShare[]; className?: string }) {
  const { balancesVisible } = useBalanceVisibility();
  const rows: Row[] = shares
    .filter((s) => s.totalPaise > 0)
    .map((s) => ({ key: s.category, label: categoryName(s.category), paise: s.totalPaise }));
  const total = rows.reduce((sum, r) => sum + r.paise, 0);
  // Kept by category, not by row index, so they stay on the same category if the rows reorder.
  const [active, setActive] = React.useState<Row['key'] | null>(null);
  // True when a legend row opened the tooltip. It can then sit over that row,
  // so it lets the pointer through instead of flickering under it.
  const [fromLegend, setFromLegend] = React.useState(false);
  const openTip = (key: Row['key'], legend = false) => {
    setActive(key);
    setFromLegend(legend);
  };
  const [tabStop, setTabStop] = React.useState<Row['key'] | null>(null);
  const [focusedKey, setFocused] = React.useState<Row['key'] | null>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const legendRef = React.useRef<HTMLUListElement>(null);
  const sliceRefs = React.useRef<(SVGPathElement | null)[]>([]);
  const titleId = React.useId();
  const indexOf = (key: Row['key'] | null) => (key === null ? -1 : rows.findIndex((r) => r.key === key));
  const activeIndex = indexOf(active);
  const shownActive = activeIndex >= 0 ? activeIndex : null;
  const stop = Math.max(0, indexOf(tabStop));
  const focusedIndex = indexOf(focusedKey);

  // Showing or hiding balances closes any open tooltip, so it never gains or loses its
  // amount in place, and it does not come back on its own.
  // A layout effect, so the tooltip closes before the browser paints. The reveal is async,
  // so a plain effect could paint one frame of the old tooltip with its new amount.
  const lastVisible = React.useRef(balancesVisible);
  useBrowserLayoutEffect(() => {
    if (lastVisible.current === balancesVisible) return;
    lastVisible.current = balancesVisible;
    setActive(null);
    // The slices stay mounted, so a slice that still holds focus (the 15 minute auto-hide
    // moves no focus) keeps its ring. Any other focus state is dropped.
    setFocused((cur) => (sliceRefs.current.some((el) => el !== null && el === document.activeElement) ? cur : null));
  }, [balancesVisible]);

  // A tap outside the ring and its legend, or Escape anywhere, closes the tooltip.
  React.useEffect(() => {
    if (shownActive === null) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || legendRef.current?.contains(target)) return;
      setActive(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActive(null);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [shownActive]);

  if (rows.length === 0) {
    return (
      <section className={cn('rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:px-6', className)}>
        <h2 className="text-base font-semibold">{t('home.categories')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t('home.categoriesEmpty')}</p>
      </section>
    );
  }

  const sweeps = sliceSweeps(rows.map((r) => r.paise));
  const starts = sweeps.map((_, i) => sweeps.slice(0, i).reduce((sum, s) => sum + s, 0));
  const percent = (paise: number) => percentOf(paise, total);
  // While balances are hidden the percent is the only figure shown, so a slice that
  // rounds to 0 says "<1" instead of a misleading 0. The shown state stays as it was.
  const shownPercent = (paise: number) => {
    const p = percent(paise);
    return !balancesVisible && p === 0 && paise > 0 ? t('ring.percentBelowOne') : String(p);
  };
  const tinyWhileHidden = (paise: number) => !balancesVisible && percent(paise) === 0 && paise > 0;
  const ringLabel = t('ring.label', { category: rows[0].label, percent: shownPercent(rows[0].paise) });

  const moveTo = (index: number) => {
    setTabStop(rows[index].key);
    openTip(rows[index].key);
    sliceRefs.current[index]?.focus();
  };
  const onSliceKey = (e: React.KeyboardEvent<SVGPathElement>, index: number) => {
    const last = rows.length - 1;
    if (e.key === 'Escape') {
      e.preventDefault();
      setActive(null);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      moveTo(index === last ? 0 : index + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveTo(index === 0 ? last : index - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      moveTo(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      moveTo(last);
    }
  };

  const tip = shownActive !== null ? rows[shownActive] : null;
  const tipAngle = shownActive !== null ? starts[shownActive] + sweeps[shownActive] / 2 : 0;
  // The tooltip sits just outside the ring, above it for a slice in the upper
  // half and below it for the lower half, lined up with the slice. It never
  // covers a slice, so the pointer can rest on it and still reach every slice.
  const tipX = Math.min(130, Math.max(30, CENTER + 60 * Math.sin(tipAngle)));
  const tipAbove = Math.cos(tipAngle) >= 0;

  return (
    <section
      className={cn(
        'grid gap-x-8 gap-y-3 rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:grid-cols-[180px_1fr] lg:px-6',
        className,
      )}
      aria-labelledby={`${titleId}-title`}
    >
      <h2 id={`${titleId}-title`} className="text-base font-semibold lg:col-start-2 lg:row-start-1 lg:self-end">
        {t('home.categories')}
      </h2>
      <div className="flex items-start justify-center lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <div
          ref={wrapRef}
          className="relative"
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse' || e.pointerType === 'pen') setActive(null);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setActive(null);
          }}
        >
          <svg
            viewBox="0 0 160 160"
            width={170}
            height={170}
            role="group"
            aria-label={ringLabel}
            className="overflow-visible"
          >
            {rows.map((row, i) => {
              const gap = rows.length > 1 ? Math.min(GAP, sweeps[i] * 0.3) : 0;
              const from = starts[i] + gap / 2;
              const to = starts[i] + sweeps[i] - gap / 2;
              const isActive = shownActive === i;
              // The focus ring shows whenever the slice has focus, whatever the tooltip does.
              const hasFocus = focusedIndex === i;
              return (
                <path
                  key={row.key}
                  ref={(el) => {
                    sliceRefs.current[i] = el;
                  }}
                  d={arcPath(from, to)}
                  fillRule="evenodd"
                  fill={categoryColor(row.key)}
                  stroke={hasFocus || isActive ? 'hsl(var(--foreground))' : 'none'}
                  strokeWidth={hasFocus ? 3.5 : isActive ? 2 : 0}
                  role="img"
                  aria-label={
                    balancesVisible
                      ? t('ring.slice', { category: row.label, amount: formatInr(row.paise), percent: String(percent(row.paise)) })
                      : tinyWhileHidden(row.paise)
                        ? t('ring.sliceHiddenTiny', { category: row.label })
                        : t('ring.sliceHidden', { category: row.label, percent: shownPercent(row.paise) })
                  }
                  tabIndex={i === stop ? 0 : -1}
                  className="cursor-pointer outline-none"
                  data-testid="ring-slice"
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse' || e.pointerType === 'pen') openTip(row.key);
                  }}
                  onClick={() => {
                    // A tap also focuses the slice, so it only opens. A tap outside or Escape closes.
                    setTabStop(row.key);
                    openTip(row.key);
                  }}
                  onFocus={() => {
                    setTabStop(row.key);
                    setFocused(row.key);
                    openTip(row.key);
                  }}
                  onBlur={() => setFocused((cur) => (cur === row.key ? null : cur))}
                  onKeyDown={(e) => onSliceKey(e, i)}
                />
              );
            })}
            <text x={CENTER} y="76" textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))" aria-hidden="true">
              {t('ring.kinds', { count: String(rows.length) })}
            </text>
            <text x={CENTER} y="94" textAnchor="middle" fontSize="15" fontWeight="700" fill="hsl(var(--foreground))" aria-hidden="true">
              {balancesVisible ? formatInrCompact(total) : MASKED_BALANCE_COMPACT}
            </text>
          </svg>
          {tip && (
            <div
              data-testid="ring-tooltip"
              aria-hidden="true"
              className={cn(
                'absolute z-10 w-max max-w-[11rem] -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md',
                fromLegend && 'pointer-events-none',
              )}
              style={{ left: `${(tipX / 160) * 100}%`, ...(tipAbove ? { bottom: '100%' } : { top: '100%' }) }}
              data-side={tipAbove ? 'above' : 'below'}
              // Opened from a slice, it may sit over the heading or the top legend rows on a phone,
              // so a tap on it closes it. Closing on click, not pointerdown, keeps the tap from
              // reaching the row beneath. Opened from a legend row it lets the pointer through,
              // because that row already shows the same name, amount and percent.
              onClick={() => setActive(null)}
            >
              <div className="flex items-center gap-1.5 font-medium">
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: categoryColor(tip.key) }} />
                {tip.label}
              </div>
              <div className="mt-0.5 flex items-baseline gap-2">
                {balancesVisible && <span className="text-sm font-semibold tabular-nums">{formatInr(tip.paise)}</span>}
                <span className={balancesVisible ? 'text-muted-foreground' : 'text-sm font-semibold tabular-nums'}>
                  {`${shownPercent(tip.paise)}%`}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="lg:col-start-2">
        {/* A legend row opens its slice's tooltip on hover or tap, a bigger target than a thin slice. */}
        <ul ref={legendRef}>
          {rows.map((row, i) => (
            <li
              key={row.key}
              className={cn(
                'flex cursor-pointer items-center gap-3 border-b border-border py-2 text-sm last:border-b-0',
                shownActive === i && 'bg-muted/50',
              )}
              data-testid="ring-legend-row"
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse' || e.pointerType === 'pen') openTip(row.key, true);
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === 'mouse' || e.pointerType === 'pen') setActive(null);
              }}
              onClick={() => openTip(row.key, true)}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: categoryColor(row.key) }} aria-hidden="true" />
              <span className="flex-1">{row.label}</span>
              <Money paise={row.paise} className="font-semibold" />
              <span className="w-10 text-right text-xs text-muted-foreground">
                {balancesVisible ? `${percent(row.paise)}%` : MASKED_BALANCE_COMPACT}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
