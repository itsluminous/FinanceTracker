/**
 * The category ring: every category with value is its own slice and legend
 * row (no "Other"), and each slice has a tooltip with its name, amount and
 * percent on hover, tap and keyboard focus. While balances are hidden the
 * ring keeps its slices, and the tooltip shows only the name and percent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { BALANCE_VISIBILITY_STORAGE_KEY, BalanceVisibilityProvider, useBalanceVisibility } from '@/components/balance-visibility';
import { CategoryBreakdown } from '@/components/category-breakdown';
import type { CategoryShare } from '@/lib/home-data';
import { formatInr } from '@/lib/money';

const RUPEE_DIGITS = /₹\s?-?[\d.,]+/;

/** Ten categories, so the old grouping (eight slices at most) would have made an "Other" slice. */
const shares: CategoryShare[] = [
  { category: 'equity_mutual_funds', totalPaise: 40_00_000_00 },
  { category: 'fixed_deposits', totalPaise: 20_00_000_00 },
  { category: 'bank_balance', totalPaise: 10_00_000_00 },
  { category: 'ppf', totalPaise: 8_00_000_00 },
  { category: 'epf', totalPaise: 7_00_000_00 },
  { category: 'nps', totalPaise: 6_00_000_00 },
  { category: 'bonds', totalPaise: 4_00_000_00 },
  { category: 'us_stocks', totalPaise: 3_00_000_00 },
  { category: 'gold_etfs_funds', totalPaise: 1_50_000_00 },
  { category: 'esops', totalPaise: 50_000_00 },
];
const total = shares.reduce((sum, s) => sum + s.totalPaise, 0);

function showBalances() {
  sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
}

function renderRing(ui: ReactElement = <CategoryBreakdown shares={shares} />) {
  return render(<BalanceVisibilityProvider>{ui}</BalanceVisibilityProvider>);
}

const slice = (name: RegExp) => screen.getByRole('img', { name });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('category ring tooltip', () => {
  it('shows the name, amount and percent of a hovered slice', () => {
    showBalances();
    renderRing();
    fireEvent.pointerEnter(slice(/^Fixed deposits/), { pointerType: 'mouse' });
    const tip = screen.getByTestId('ring-tooltip');
    expect(tip.textContent).toContain('Fixed deposits');
    expect(tip.textContent).toContain(formatInr(20_00_000_00));
    expect(tip.textContent).toContain(`${Math.round((20_00_000_00 / total) * 100)}%`);
  });

  it('shows a small slice on its own, by tap and by keyboard focus', () => {
    showBalances();
    renderRing();
    fireEvent.click(slice(/^ESOPs/));
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('ESOPs');
    expect(screen.getByTestId('ring-tooltip').textContent).toContain(formatInr(50_000_00));

    fireEvent.focus(slice(/^Bonds/));
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('Bonds');
    fireEvent.keyDown(slice(/^Bonds/), { key: 'Escape' });
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
  });

  it('gives each slice an accessible name with its amount and percent, and one tab stop for the ring', () => {
    showBalances();
    renderRing();
    const slices = screen.getAllByRole('img').filter((el) => el.tagName.toLowerCase() === 'path');
    expect(slices).toHaveLength(shares.length);
    expect(slices[0].getAttribute('aria-label')).toMatch(/^Equity mutual funds, .*₹.*, \d+%$/);
    expect(slices.filter((s) => s.getAttribute('tabindex') === '0')).toHaveLength(1);
    // The arrow keys move along the slices.
    fireEvent.keyDown(slices[0], { key: 'ArrowRight' });
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('Fixed deposits');
  });
});

describe('category ring taps, focus and legend', () => {
  it('keeps the tooltip open on a tap, which focuses the slice and then clicks it', () => {
    showBalances();
    renderRing();
    const esops = slice(/^ESOPs/);
    fireEvent.focus(esops);
    fireEvent.click(esops);
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('ESOPs');
    // A second slice opens on the first tap too.
    const bonds = slice(/^Bonds/);
    fireEvent.blur(esops, { relatedTarget: bonds });
    fireEvent.focus(bonds);
    fireEvent.click(bonds);
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('Bonds');
  });

  it('keeps a focus ring on the focused slice after Escape closes its tooltip', () => {
    showBalances();
    renderRing();
    const ppf = slice(/^PPF/);
    fireEvent.focus(ppf);
    fireEvent.keyDown(ppf, { key: 'Escape' });
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
    expect(ppf.getAttribute('stroke')).not.toBe('none');
  });

  it('closes a hover tooltip with Escape when focus is elsewhere', () => {
    showBalances();
    renderRing();
    fireEvent.pointerEnter(slice(/^NPS/), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
  });

  it('opens a slice tooltip from its legend row, a bigger target than a thin slice', () => {
    showBalances();
    renderRing();
    const rows = screen.getAllByTestId('ring-legend-row');
    const esopsRow = rows.find((r) => r.textContent?.includes('ESOPs'));
    fireEvent.pointerDown(esopsRow!);
    fireEvent.click(esopsRow!);
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('ESOPs');
  });

  it('opens a tooltip with only the name and percent from a legend row while balances are hidden', () => {
    renderRing();
    fireEvent.click(screen.getAllByTestId('ring-legend-row')[0]);
    const tip = screen.getByTestId('ring-tooltip');
    expect(tip.textContent).toBe(`Equity mutual funds${Math.round((40_00_000_00 / total) * 100)}%`);
    expect(tip.textContent).not.toMatch(RUPEE_DIGITS);
  });
});

function EyeButton() {
  const { toggleBalances } = useBalanceVisibility();
  return (
    <button type="button" onClick={() => void toggleBalances()}>
      eye
    </button>
  );
}

describe('category ring after balances hide', () => {
  it('does not reopen a tooltip or focus ring by itself when balances show again', async () => {
    showBalances();
    render(
      <BalanceVisibilityProvider check={async () => ({ ok: true })}>
        <EyeButton />
        <CategoryBreakdown shares={shares} />
      </BalanceVisibilityProvider>,
    );
    const ppf = slice(/^PPF/);
    fireEvent.focus(ppf);
    fireEvent.click(ppf);
    expect(screen.getByTestId('ring-tooltip')).toBeTruthy();
    const eye = screen.getByRole('button', { name: 'eye' });
    await act(async () => {
      fireEvent.click(eye);
    });
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
    await act(async () => {
      fireEvent.click(eye);
    });
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
    expect(slice(/^PPF/).getAttribute('stroke')).toBe('none');
  });

  it('draws a thicker stroke for focus than for hover, so the focused slice stands out', () => {
    showBalances();
    renderRing();
    const ppf = slice(/^PPF/);
    fireEvent.focus(ppf);
    fireEvent.pointerEnter(slice(/^NPS/), { pointerType: 'mouse' });
    expect(Number(ppf.getAttribute('stroke-width'))).toBeGreaterThan(Number(slice(/^NPS/).getAttribute('stroke-width')));
  });
});

describe('category ring tooltip placement', () => {
  it('sits above the ring for an upper slice and below it for a lower one, never over a slice', () => {
    showBalances();
    renderRing();
    // Equity mutual funds starts at 12 o'clock; Fixed deposits is centred at 6 o'clock.
    fireEvent.pointerEnter(slice(/^Equity mutual funds/), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').getAttribute('data-side')).toBe('above');
    fireEvent.pointerEnter(slice(/^Fixed deposits/), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').getAttribute('data-side')).toBe('below');
  });

  it('opens the next slice straight after a lower one', () => {
    showBalances();
    renderRing();
    fireEvent.pointerEnter(slice(/^Fixed deposits/), { pointerType: 'mouse' });
    fireEvent.pointerEnter(slice(/^Bank balance/), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('Bank balance');
  });

  it('can be hovered, and a tap on it closes it', () => {
    showBalances();
    renderRing();
    fireEvent.click(slice(/^PPF/));
    const tip = screen.getByTestId('ring-tooltip');
    expect(tip.className).not.toContain('pointer-events-none');
    fireEvent.click(tip);
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
  });

  it('lets the pointer through when a legend row opened it, so it cannot flicker over that row', () => {
    showBalances();
    renderRing();
    const row = screen.getAllByTestId('ring-legend-row').find((r) => r.textContent?.includes('Fixed deposits'))!;
    fireEvent.pointerEnter(row, { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').className).toContain('pointer-events-none');
    fireEvent.pointerEnter(slice(/^Fixed deposits/), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').className).not.toContain('pointer-events-none');
  });

  it('marks a legend tap as legend-opened, and a slice tap or keyboard focus clears that', () => {
    showBalances();
    renderRing();
    const row = screen.getAllByTestId('ring-legend-row').find((r) => r.textContent?.includes('PPF'))!;
    fireEvent.click(row);
    expect(screen.getByTestId('ring-tooltip').className).toContain('pointer-events-none');
    fireEvent.click(slice(/^PPF/));
    expect(screen.getByTestId('ring-tooltip').className).not.toContain('pointer-events-none');
    fireEvent.click(row);
    fireEvent.focus(slice(/^NPS/));
    expect(screen.getByTestId('ring-tooltip').className).not.toContain('pointer-events-none');
    fireEvent.click(row);
    fireEvent.keyDown(slice(/^NPS/), { key: 'ArrowRight' });
    expect(screen.getByTestId('ring-tooltip').className).not.toContain('pointer-events-none');
  });

  it('stays on the same category when the rows reorder', () => {
    showBalances();
    const { rerender } = renderRing();
    fireEvent.click(slice(/^PPF/));
    const reordered = [...shares].reverse();
    rerender(
      <BalanceVisibilityProvider>
        <CategoryBreakdown shares={reordered} />
      </BalanceVisibilityProvider>,
    );
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('PPF');
  });
});

describe('category ring has no Other', () => {
  it('draws every category with value as its own slice and legend row', () => {
    showBalances();
    const { container } = renderRing();
    const rows = within(container.querySelector('ul') as HTMLElement).getAllByRole('listitem');
    expect(rows).toHaveLength(shares.length);
    expect(container.textContent).not.toMatch(/\bOther\b/);
    expect(container.querySelectorAll('path[role="img"]')).toHaveLength(shares.length);
  });

  it('keeps every amount hidden but still draws every slice while balances are hidden', () => {
    const { container } = renderRing();
    expect(container.textContent).not.toMatch(RUPEE_DIGITS);
    expect(container.querySelectorAll('path[role="img"]')).toHaveLength(shares.length);
    expect(container.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
    expect(container.textContent).not.toMatch(/\bOther\b/);
  });
});
