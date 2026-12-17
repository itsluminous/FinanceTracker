/**
 * The split legend under the trend chart and the hover or touch tooltip. On a
 * phone (below md) the open tooltip lists every line and would sit over the
 * legend, so the legend goes invisible, keeping its space, until the tooltip
 * closes. Wider screens keep both. With the split off nothing changes.
 *
 * jsdom lays nothing out, so recharts cannot place a real pointer. Its Tooltip
 * is swapped for one the test opens and closes, which renders the card's own
 * tooltip content into the card's host the way recharts does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type * as React from 'react';
import { BalanceVisibilityProvider } from '@/components/balance-visibility';
import { FloatingTooltip, TrendCard, TrendTooltip } from '@/components/trend-card';
import type { SeriesPoint } from '@/lib/home-data';
import { bucketize } from '@/lib/trend-buckets';

const tip = vi.hoisted(() => ({
  open: null as null | ((open: boolean) => void),
  /** False makes the stub pass an empty payload, as recharts can. */
  withPayload: true,
  /** The point the stub passes as its payload; set below from the test data. */
  point: null as unknown,
  /** Where the stub says the pointer is; recharts snaps x to a point. */
  coord: { x: 100, y: 40 },
  rerender: null as null | (() => void),
}));

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  const R = await import('react');
  const { createPortal: portalTo } = await import('react-dom');
  function Tooltip({ content, portal }: { content: React.ReactElement<Record<string, unknown>>; portal?: HTMLElement | null }) {
    const [active, setActive] = R.useState(false);
    const [, bump] = R.useReducer((n: number) => n + 1, 0);
    R.useEffect(() => {
      tip.open = setActive;
      tip.rerender = bump;
    }, []);
    const payload = active && tip.withPayload ? [{ payload: tip.point }] : [];
    const el = R.cloneElement(content, { active, payload, coordinate: { ...tip.coord } });
    return portal ? portalTo(el, portal) : null;
  }
  return { ...actual, Tooltip };
});

const points: SeriesPoint[] = [
  { date: '2026-09-01', totalPaise: 3_00_000_00, categories: { bank_balance: 1_00_000_00, ppf: 2_00_000_00 } },
  { date: '2026-10-01', totalPaise: 4_50_000_00, categories: { bank_balance: 1_50_000_00, ppf: 2_00_000_00, nps: 1_00_000_00 } },
  { date: '2026-11-01', totalPaise: 6_00_000_00, categories: { bank_balance: 3_50_000_00, ppf: 2_00_000_00, nps: 50_000_00 } },
];

const [, , lastPoint] = bucketize(
  points.map((p) => ({ date: new Date(`${p.date}T00:00:00`), totalBalance: p.totalPaise, categories: p.categories })),
  'day',
);
tip.point = lastPoint;

const renderCard = () =>
  render(
    <BalanceVisibilityProvider>
      <TrendCard points={points} range="3m" onRangeChange={() => {}} subject="Family total" />
    </BalanceVisibilityProvider>,
  );
const toggle = () => screen.getByRole('button', { name: 'Show split' });
const legend = () => screen.getByTestId('trend-legend');
const classes = (el: HTMLElement) => el.className.split(/\s+/);
const setTooltip = (open: boolean) => act(() => tip.open?.(open));
const moveTo = (x: number) =>
  act(() => {
    tip.coord = { x, y: 40 };
    tip.rerender?.();
  });

let restore: () => void;
beforeEach(() => {
  sessionStorage.clear();
  tip.open = null;
  tip.rerender = null;
  tip.withPayload = true;
  tip.coord = { x: 100, y: 40 };
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
  restore = () => {
    if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original);
  };
});
afterEach(() => restore());

describe('split legend while the tooltip is open', () => {
  it('goes invisible below md while the tooltip is open, and comes back when it closes', () => {
    renderCard();
    fireEvent.click(toggle());
    expect(classes(legend())).not.toContain('max-md:invisible');

    setTooltip(true);
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
    expect(classes(legend())).toContain('max-md:invisible');

    setTooltip(false);
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
    expect(classes(legend())).not.toContain('max-md:invisible');
  });

  it('keeps the legend on wider screens: it is hidden only by the below-md rule', () => {
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    const tokens = classes(legend());
    // No unprefixed or md-and-up hide, so at md (768px) and wider the legend stays.
    expect(tokens).not.toContain('invisible');
    expect(tokens).not.toContain('hidden');
    expect(tokens.filter((c) => /(^|:)(invisible|hidden)$/.test(c))).toEqual(['max-md:invisible']);
  });

  it('keeps its place and its names while hidden, so nothing moves', () => {
    renderCard();
    fireEvent.click(toggle());
    const before = within(legend()).getAllByRole('listitem').map((li) => li.textContent);
    setTooltip(true);
    // visibility, not removal: the list is still laid out with every line.
    expect(within(legend()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(before);
    expect(legend().getAttribute('aria-label')).toBe('Lines by category');
    expect(before).toEqual(['Bank balance', 'NPS', 'PPF']);
  });

  it('comes back when the split is turned off and on again after the tooltip went away', () => {
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    fireEvent.click(toggle());
    setTooltip(false);
    fireEvent.click(toggle());
    expect(classes(legend())).not.toContain('max-md:invisible');
  });

  it('hides when the split is turned on while the tooltip is already open', () => {
    renderCard();
    setTooltip(true);
    fireEvent.click(toggle());
    expect(classes(legend())).toContain('max-md:invisible');
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(classes(legend())).toContain('max-md:invisible');
    setTooltip(false);
    expect(classes(legend())).not.toContain('max-md:invisible');
  });

  it('comes back when Escape dismisses the tooltip, which recharts hides while still active', () => {
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    expect(classes(legend())).toContain('max-md:invisible');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
    expect(classes(legend())).not.toContain('max-md:invisible');
  });

  it('shows the tooltip again, and hides the legend, when the pointer returns to the dismissed point', () => {
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
    moveTo(200);
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
    moveTo(100);
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
    expect(classes(legend())).toContain('max-md:invisible');
  });

  it('dismisses the tooltip at the point the pointer moved to', () => {
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    moveTo(200);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
    expect(classes(legend())).not.toContain('max-md:invisible');
    moveTo(100);
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
    expect(classes(legend())).toContain('max-md:invisible');
  });

  it('keeps the legend when Escape was pressed off the chart and the pointer comes back to the same point', () => {
    // recharts keeps the last point after the pointer leaves and keeps its
    // tooltip hidden there until the pointer moves.
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    setTooltip(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    setTooltip(true);
    expect(screen.queryByTestId('trend-tooltip-float')).toBeNull();
    expect(classes(legend())).not.toContain('max-md:invisible');
    moveTo(200);
    expect(classes(legend())).toContain('max-md:invisible');
  });

  it('stays visible when the tooltip is active with no point under it', () => {
    tip.withPayload = false;
    renderCard();
    fireEvent.click(toggle());
    setTooltip(true);
    expect(classes(legend())).not.toContain('max-md:invisible');
  });

  it('stays visible while the arrow keys read the chart, which opens no tooltip', () => {
    renderCard();
    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByTestId('trend-scroller'), { key: 'End' });
    expect(screen.getByTestId('trend-point').textContent).toContain('Bank balance');
    expect(classes(legend())).not.toContain('max-md:invisible');
  });
});

describe('with the split off', () => {
  it('has no legend before, during or after the tooltip, as before', () => {
    renderCard();
    expect(screen.queryByTestId('trend-legend')).toBeNull();
    setTooltip(true);
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
    expect(screen.queryByTestId('trend-legend')).toBeNull();
    setTooltip(false);
    expect(screen.queryByTestId('trend-legend')).toBeNull();
  });

  it('shows the tooltip again after Escape once the pointer reaches another point', () => {
    renderCard();
    setTooltip(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    moveTo(200);
    moveTo(100);
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
  });
});

describe('FloatingTooltip onShownChange', () => {
  const scroller = (width = 800) => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollLeft', { value: 0 });
    Object.defineProperty(el, 'clientWidth', { value: width });
    Object.defineProperty(el, 'clientHeight', { value: 260 });
    return el;
  };
  const pointPayload = [{ payload: lastPoint }];
  const float = (active: boolean, x: number, onShownChange: (shown: boolean) => void) => (
    <FloatingTooltip scroller={scroller()} active={active} payload={pointPayload} coordinate={{ x, y: 40 }} onShownChange={onShownChange}>
      <TrendTooltip level="day" />
    </FloatingTooltip>
  );

  it('says true when it shows and false when it goes inactive, scrolls out of view or unmounts', () => {
    const seen: boolean[] = [];
    const onShownChange = (s: boolean) => seen.push(s);
    const { rerender, unmount } = render(float(true, 100, onShownChange));
    expect(seen.at(-1)).toBe(true);
    rerender(float(false, 100, onShownChange));
    expect(seen.at(-1)).toBe(false);
    rerender(float(true, 100, onShownChange));
    expect(seen.at(-1)).toBe(true);
    // A point past the chart's right edge has no tooltip.
    rerender(float(true, 900, onShownChange));
    expect(seen.at(-1)).toBe(false);
    rerender(float(true, 100, onShownChange));
    unmount();
    expect(seen.at(-1)).toBe(false);
  });

  it('is optional', () => {
    render(
      <FloatingTooltip scroller={scroller()} active payload={pointPayload} coordinate={{ x: 100, y: 40 }}>
        <TrendTooltip level="day" />
      </FloatingTooltip>,
    );
    expect(screen.getByTestId('trend-tooltip-float')).toBeTruthy();
  });
});

