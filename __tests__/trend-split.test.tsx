/**
 * The trend card's Show split view: one line per category, summed over the
 * ticked members, with a legend, a sorted tooltip and a keyboard line that
 * all hide amounts while balances are hidden. Off, the card is as before.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import {
  BALANCE_VISIBILITY_STORAGE_KEY,
  BalanceVisibilityProvider,
  MASKED_BALANCE,
  MASKED_BALANCE_COMPACT,
} from '@/components/balance-visibility';
import { FloatingTooltip, TrendCard, TrendTooltip, splitLines } from '@/components/trend-card';
import { CATEGORY_DASHES, CATEGORY_MARKERS } from '@/lib/category-colors';
import { CATEGORIES } from '@/lib/categories';
import type { CategoryValue } from '@/lib/db/values';
import { familyCategorySeries, familySeries, groupByMember, seriesFrom, type SeriesPoint } from '@/lib/home-data';
import { formatInr } from '@/lib/money';
import { bucketize } from '@/lib/trend-buckets';

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const C = '00000000-0000-4000-8000-0000000000c1';
const RUPEE_DIGITS = /₹\s?-?[\d.,]+/;

const rows: CategoryValue[] = [
  { memberId: A, date: '2026-10-01', category: 'bank_balance', valuePaise: 1_00_000_00 },
  { memberId: A, date: '2026-10-01', category: 'ppf', valuePaise: 50_000_00 },
  { memberId: A, date: '2026-11-01', category: 'bank_balance', valuePaise: 1_20_000_00 },
  { memberId: A, date: '2026-11-01', category: 'ppf', valuePaise: 55_000_00 },
  { memberId: B, date: '2026-10-15', category: 'fixed_deposits', valuePaise: 2_00_000_00 },
  { memberId: B, date: '2026-10-15', category: 'bank_balance', valuePaise: 30_000_00 },
  { memberId: C, date: '2026-09-01', category: 'epf', valuePaise: 3_33_333_00 },
];

/** Three days with three categories, and one category that is zero on every day. */
const points: SeriesPoint[] = [
  { date: '2026-09-01', totalPaise: 3_00_000_00, categories: { bank_balance: 1_00_000_00, ppf: 2_00_000_00, bonds: 0 } },
  { date: '2026-10-01', totalPaise: 4_50_000_00, categories: { bank_balance: 1_50_000_00, ppf: 2_00_000_00, nps: 1_00_000_00, bonds: 0 } },
  { date: '2026-11-01', totalPaise: 6_00_000_00, categories: { bank_balance: 3_50_000_00, ppf: 2_00_000_00, nps: 50_000_00, bonds: 0 } },
];
const plain: SeriesPoint[] = points.map(({ date, totalPaise }) => ({ date, totalPaise }));

function showBalances() {
  sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
}

function renderShown(ui: ReactElement) {
  return render(<BalanceVisibilityProvider>{ui}</BalanceVisibilityProvider>);
}

const card = (p: readonly SeriesPoint[] = points) => (
  <TrendCard points={p} range="3m" onRangeChange={() => {}} subject="Family total" />
);
const toggle = () => screen.getByRole('button', { name: 'Show split' });
const yTicks = (container: HTMLElement) =>
  [...container.querySelectorAll('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value')].map((n) => n.textContent);

let restore: () => void;
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
  restore = () => {
    if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original);
  };
});
afterEach(() => restore());

describe('split data', () => {
  it('sums each category over the ticked members only, with the same totals as the plain series', () => {
    const history = groupByMember(rows);
    const ticked = new Set([A, B]);
    const split = familyCategorySeries(history, ticked);
    expect(split.map(({ date, totalPaise }) => ({ date, totalPaise }))).toEqual(familySeries(history, ticked));
    expect(split.find((p) => p.date === '2026-11-01')?.categories).toEqual({
      bank_balance: 1_20_000_00 + 30_000_00,
      ppf: 55_000_00,
      fixed_deposits: 2_00_000_00,
    });
    // Meera is not ticked, so EPF is in no point.
    expect(split.every((p) => p.categories && !('epf' in p.categories))).toBe(true);
    for (const p of split) {
      const sum = Object.values(p.categories ?? {}).reduce((a, b) => a + (b ?? 0), 0);
      expect(sum).toBe(p.totalPaise);
    }
  });

  it('carries the split into a range and on to today', () => {
    const split = familyCategorySeries(groupByMember(rows), new Set([A]));
    const ranged = seriesFrom(split, '2026-10-20', '2026-12-01');
    expect(ranged[0]).toEqual({ date: '2026-10-20', totalPaise: 1_50_000_00, categories: { bank_balance: 1_00_000_00, ppf: 50_000_00 } });
    expect(ranged[ranged.length - 1].categories).toEqual({ bank_balance: 1_20_000_00, ppf: 55_000_00 });
  });

  it('leaves out a category that is zero over the whole range, and orders the lines by the last day', () => {
    expect(splitLines(points).map((l) => l.key)).toEqual(['bank_balance', 'ppf', 'nps']);
    expect(splitLines(plain)).toEqual([]);
  });

  it('keeps every category as its own line, with no Other', () => {
    const many: SeriesPoint[] = [
      {
        date: '2026-11-01',
        totalPaise: 0,
        categories: {
          bank_balance: 1, ppf: 2, epf: 3, nps: 4, bonds: 5, esops: 6, us_stocks: 7, gold_etfs_funds: 8, real_estate: 9, ulip: 10,
        },
      },
    ];
    const lines = splitLines(many);
    expect(lines).toHaveLength(10);
    expect(lines.map((l) => l.label).join(' ')).not.toMatch(/\bOther\b/);
    expect(new Set(lines.map((l) => l.color)).size).toBe(10);
  });
});

describe('split toggle', () => {
  it('is off by default, and off the card draws the total as before', () => {
    const { container } = renderShown(card());
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('.recharts-area')).toHaveLength(1);
    expect(container.querySelectorAll('.recharts-line')).toHaveLength(0);
    expect(screen.queryByTestId('trend-legend')).toBeNull();
  });

  it('is not offered when the points carry no split', () => {
    renderShown(card(plain));
    expect(screen.queryByRole('button', { name: 'Show split' })).toBeNull();
  });

  it('is a labelled button in the tab order that turns the split on and off', () => {
    const { container } = renderShown(card());
    const button = toggle();
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('tabindex')).not.toBe('-1');
    button.focus();
    expect(document.activeElement).toBe(button);

    fireEvent.click(button);
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('.recharts-area')).toHaveLength(0);
    expect(container.querySelectorAll('.recharts-line')).toHaveLength(3);
    const legend = within(screen.getByTestId('trend-legend')).getAllByRole('listitem').map((li) => li.textContent);
    // Balances are hidden here, so the legend goes by name and gives no share away.
    expect(legend).toEqual(['Bank balance', 'NPS', 'PPF']);

    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('.recharts-area')).toHaveLength(1);
    expect(screen.queryByTestId('trend-legend')).toBeNull();
  });

  it('masks the axis and says which lines it draws, with no amount, while hidden', () => {
    const { container } = renderShown(card());
    fireEvent.click(toggle());
    expect(yTicks(container).length).toBeGreaterThan(0);
    expect(yTicks(container).every((text) => text === MASKED_BALANCE_COMPACT)).toBe(true);
    expect(container.textContent).not.toMatch(RUPEE_DIGITS);
    const summary = container.querySelector('.sr-only')?.textContent ?? '';
    expect(summary).toContain('split by category. The chart shows 3 lines, one for each of these: Bank balance, NPS, PPF.');
    // The total line is not drawn in the split view, so the summary says nothing about it.
    expect(summary).not.toContain('The line goes');
    expect(summary).not.toMatch(/\d{2,}/);
  });

  it('reads each category for a point with the arrow keys, largest first, and masks amounts while hidden', () => {
    const { unmount } = renderShown(card());
    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByTestId('trend-scroller'), { key: 'End' });
    const hidden = screen.getByTestId('trend-point').textContent ?? '';
    expect(hidden).toMatch(/: Hidden\. Bank balance, NPS, PPF$/);
    expect(hidden).not.toMatch(RUPEE_DIGITS);
    unmount();

    showBalances();
    const { container } = renderShown(card());
    fireEvent.click(toggle());
    expect(yTicks(container).some((text) => RUPEE_DIGITS.test(text ?? ''))).toBe(true);
    fireEvent.keyDown(screen.getByTestId('trend-scroller'), { key: 'Home' });
    expect(screen.getByTestId('trend-point').textContent).toMatch(
      new RegExp(`PPF ${literal(formatInr(2_00_000_00))}, Bank balance ${literal(formatInr(1_00_000_00))}, NPS ${literal(formatInr(0))}$`),
    );
  });
});

describe('split tooltip', () => {
  const [, , last] = bucketize(
    points.map((p) => ({ date: new Date(`${p.date}T00:00:00`), totalBalance: p.totalPaise, categories: p.categories })),
    'day',
  );
  const lines = splitLines(points);

  it('lists each line for the day, largest first', () => {
    showBalances();
    renderShown(<TrendTooltip active payload={[{ payload: last }]} level="day" split={lines} />);
    const items = within(screen.getByTestId('trend-tooltip-split')).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      `Bank balance${formatInr(3_50_000_00)}`,
      `PPF${formatInr(2_00_000_00)}`,
      `NPS${formatInr(50_000_00)}`,
    ]);
  });

  it('masks every amount while hidden', () => {
    const { container } = renderShown(<TrendTooltip active payload={[{ payload: last }]} level="day" split={lines} />);
    expect(container.textContent).not.toMatch(RUPEE_DIGITS);
    const items = within(screen.getByTestId('trend-tooltip-split')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    for (const item of items) expect(item.textContent).toContain(MASKED_BALANCE);
  });

  it('has no split part when the split is off', () => {
    showBalances();
    renderShown(<TrendTooltip active payload={[{ payload: last }]} level="day" />);
    expect(screen.queryByTestId('trend-tooltip-split')).toBeNull();
  });
});

describe('split lines are told apart by more than colour', () => {
  it('gives neighbouring categories different dash patterns, repeated in the legend', () => {
    const many = splitLines(points);
    showBalances();
    const { container } = renderShown(card());
    fireEvent.click(toggle());
    const dashes = [...container.querySelectorAll('.recharts-line path.recharts-curve')].map((el) =>
      el.getAttribute('stroke-dasharray') ?? '',
    );
    expect(new Set(dashes).size).toBeGreaterThan(1);
    const legend = screen.getByTestId('trend-legend');
    const keyDashes = [...legend.querySelectorAll('line')].map((el) => el.getAttribute('stroke-dasharray') ?? '');
    expect(keyDashes).toEqual(many.map((l) => l.dash ?? ''));
  });

  it('gives every one of the 20 categories its own dash and marker pair', () => {
    const pairs = CATEGORIES.map((c) => `${CATEGORY_DASHES[c]}|${CATEGORY_MARKERS[c]}`);
    expect(CATEGORIES).toHaveLength(20);
    expect(new Set(pairs).size).toBe(20);
  });

  it('repeats each line marker in its legend key and tooltip row', () => {
    showBalances();
    renderShown(card());
    fireEvent.click(toggle());
    const lines = splitLines(points);
    const legendMarkers = screen.getAllByTestId('trend-line-key').slice(0, splitLines(points).length).map((k) => k.querySelector('[data-marker]')?.getAttribute('data-marker'));
    expect(legendMarkers).toEqual(lines.map((l) => l.marker));
    const [, , last] = bucketize(
      points.map((p) => ({ date: new Date(`${p.date}T00:00:00`), totalBalance: p.totalPaise, categories: p.categories })),
      'day',
    );
    renderShown(<TrendTooltip active payload={[{ payload: last }]} level="day" split={lines} />);
    const rows = within(screen.getAllByTestId('trend-tooltip-split').at(-1)!).getAllByRole('listitem');
    expect(rows.every((r) => r.querySelector('[data-marker]'))).toBe(true);
  });

  it('lists the lines by name while balances are hidden, so the order gives no share away', () => {
    expect(splitLines(points, false).map((l) => l.label)).toEqual(['Bank balance', 'NPS', 'PPF']);
  });
});

describe('tooltip placement', () => {
  const [, , last] = bucketize(
    points.map((p) => ({ date: new Date(`${p.date}T00:00:00`), totalBalance: p.totalPaise, categories: p.categories })),
    'day',
  );
  const lines = splitLines(points);
  const scroller = (scrollLeft: number, width = 800, height = 260) => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollLeft', { value: scrollLeft });
    Object.defineProperty(el, 'clientWidth', { value: width });
    Object.defineProperty(el, 'clientHeight', { value: height });
    return el;
  };
  const float = (x: number, opts: { scrollLeft?: number; y?: number; width?: number } = {}) => (
    <FloatingTooltip
      scroller={scroller(opts.scrollLeft ?? 0, opts.width)}
      active
      payload={[{ payload: last }]}
      coordinate={{ x, y: opts.y ?? 40 }}
    >
      <TrendTooltip level="day" split={lines} />
    </FloatingTooltip>
  );
  /** jsdom lays nothing out, so give the tooltip a size to place. */
  const sized = (w: number, h: number) => {
    const ow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const oh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => w });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => h });
    return () => {
      if (ow) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', ow);
      if (oh) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', oh);
    };
  };

  it('renders its host outside the scroller, so a tall list can pass the chart edge', () => {
    renderShown(card());
    const host = screen.getByTestId('trend-tooltip-host');
    expect(screen.getByTestId('trend-scroller').contains(host)).toBe(false);
    expect(host.className).toContain('overflow-visible');
    expect(host.className).toContain('pointer-events-none');
  });

  it('sits below and right of the pointer on the left half when it fits, as recharts placed it', () => {
    const restore = sized(150, 100);
    try {
      renderShown(float(100, { y: 40 }));
      const box = screen.getByTestId('trend-tooltip-float');
      expect(box.style.left).toBe('112px');
      expect(box.style.top).toBe('52px');
      expect(within(box).getByTestId('trend-tooltip-split')).toBeTruthy();
    } finally {
      restore();
    }
  });

  it('sits left of the pointer on the right half, after the scroll', () => {
    const restore = sized(150, 100);
    try {
      renderShown(float(1000, { scrollLeft: 300 }));
      expect(screen.getByTestId('trend-tooltip-float').style.left).toBe(`${700 - 12 - 150}px`);
    } finally {
      restore();
    }
  });

  it('starts at the top of the plot and runs past the bottom when taller than the chart', () => {
    const restore = sized(200, 420);
    try {
      renderShown(float(100, { y: 150 }));
      expect(screen.getByTestId('trend-tooltip-float').style.top).toBe('16px');
    } finally {
      restore();
    }
  });

  it('stays inside a narrow phone chart sideways', () => {
    const restore = sized(220, 100);
    try {
      renderShown(float(150, { width: 296 }));
      const left = parseFloat(screen.getByTestId('trend-tooltip-float').style.left);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + 220).toBeLessThanOrEqual(296);
      // No room beside the pointer, so it goes under the chart, not over the point.
      expect(screen.getByTestId('trend-tooltip-float').style.top).toBe('260px');
    } finally {
      restore();
    }
  });

  it('hides when its point is scrolled out of view', () => {
    renderShown(float(100, { scrollLeft: 300 }));
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
  });

  it('renders nothing while inactive', () => {
    renderShown(
      <FloatingTooltip scroller={scroller(0)} active={false} payload={[]} coordinate={{ x: 10, y: 10 }}>
        <TrendTooltip level="day" />
      </FloatingTooltip>,
    );
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
  });
});

function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
