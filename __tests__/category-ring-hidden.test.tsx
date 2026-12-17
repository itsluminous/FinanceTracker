/**
 * While balances are hidden the category ring still shows its split: one
 * slice per category, and a tooltip with the category name and its percent.
 * No amount reaches the page in that state, not even as a masked placeholder
 * in the tooltip.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import {
  BALANCE_VISIBILITY_STORAGE_KEY,
  BalanceVisibilityProvider,
  MASKED_BALANCE,
  MASKED_BALANCE_COMPACT,
  useBalanceVisibility,
} from '@/components/balance-visibility';
import { CategoryBreakdown } from '@/components/category-breakdown';
import type { CategoryShare } from '@/lib/home-data';
import { formatInr, formatInrCompact } from '@/lib/money';

/** Odd amounts, so any trace of them in the page is easy to spot. */
const shares: CategoryShare[] = [
  { category: 'equity_mutual_funds', totalPaise: 41_23_456_78 },
  { category: 'fixed_deposits', totalPaise: 19_87_654_32 },
  { category: 'bank_balance', totalPaise: 9_76_543_21 },
  { category: 'ppf', totalPaise: 7_65_432_19 },
  { category: 'esops', totalPaise: 31_415_92 },
];
const total = shares.reduce((sum, s) => sum + s.totalPaise, 0);

/** Every form an amount could take in the page. */
function amountTraces(paise: number): string[] {
  const rupees = Math.round(paise / 100);
  const grouped = formatInr(paise).replace('₹', '');
  return [
    formatInr(paise),
    grouped,
    formatInrCompact(paise),
    formatInrCompact(paise).replace('₹', ''),
    String(rupees),
    String(paise),
    (paise / 100).toFixed(2),
  ];
}
const traces = [...shares.map((s) => s.totalPaise), total].flatMap(amountTraces);

function renderRing() {
  return render(
    <BalanceVisibilityProvider>
      <CategoryBreakdown shares={shares} />
    </BalanceVisibilityProvider>,
  );
}

function EyeButton() {
  const { toggleBalances } = useBalanceVisibility();
  return (
    <button type="button" onClick={() => void toggleBalances()}>
      eye
    </button>
  );
}

/** Hides balances from a plain event, so no click moves focus, like the expiry timer. */
function HideButton() {
  const { hideBalances } = useBalanceVisibility();
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    el?.addEventListener('hide', hideBalances);
    return () => el?.removeEventListener('hide', hideBalances);
  }, [hideBalances]);
  return <span ref={ref} data-testid="hide-now" />;
}

const slices = () => document.querySelectorAll('path[data-testid="ring-slice"]');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('category ring while balances are hidden', () => {
  it('draws the same slices as when balances show', () => {
    const hidden = renderRing();
    expect(slices()).toHaveLength(shares.length);
    expect(slices()[0].getAttribute('aria-label')).not.toContain('₹');
    const hiddenPaths = [...slices()].map((p) => p.getAttribute('d'));
    hidden.unmount();
    sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
    renderRing();
    // The second render really is the shown state: its slice names carry the amount.
    expect(slices()[0].getAttribute('aria-label')).toContain('₹');
    expect([...slices()].map((p) => p.getAttribute('d'))).toEqual(hiddenPaths);
  });

  it('shows the category name and percent on hover, with no amount, placeholder or total', () => {
    renderRing();
    fireEvent.pointerEnter(screen.getByRole('img', { name: /^Fixed deposits/ }), { pointerType: 'mouse' });
    const tip = screen.getByTestId('ring-tooltip');
    expect(tip.textContent).toContain('Fixed deposits');
    expect(tip.textContent).toContain(`${Math.round((19_87_654_32 / total) * 100)}%`);
    expect(tip.textContent).not.toContain('₹');
    expect(tip.textContent).not.toContain(MASKED_BALANCE);
    expect(tip.textContent).not.toContain(MASKED_BALANCE_COMPACT);
    expect(tip.textContent).not.toContain('••');
    expect(tip.textContent).not.toMatch(/Hidden/i);
  });

  it('opens the tooltip by tap and by keyboard, and the arrow keys move along the slices', () => {
    renderRing();
    const first = screen.getByRole('img', { name: /^Equity mutual funds/ });
    expect(first.getAttribute('tabindex')).toBe('0');
    fireEvent.click(screen.getByRole('img', { name: /^PPF/ }));
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('PPF');
    fireEvent.focus(first);
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('Equity mutual funds');
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('Fixed deposits');
  });

  it('names each slice with its category and percent for screen readers', () => {
    renderRing();
    const labels = [...slices()].map((p) => p.getAttribute('aria-label'));
    expect(labels[0]).toBe(`Equity mutual funds, ${Math.round((41_23_456_78 / total) * 100)}%`);
    expect(labels[4]).toBe('ESOPs, less than 1%');
  });

  it('says "<1%" for a slice that rounds to 0', () => {
    renderRing();
    fireEvent.pointerEnter(screen.getByRole('img', { name: /^ESOPs/ }), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('<1%');
  });

  it('closes an open tooltip when balances hide, leaving no amount in the page', async () => {
    sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
    render(
      <BalanceVisibilityProvider check={async () => ({ ok: true })}>
        <EyeButton />
        <CategoryBreakdown shares={shares} />
      </BalanceVisibilityProvider>,
    );
    fireEvent.pointerEnter(screen.getByRole('img', { name: /^Fixed deposits/ }), { pointerType: 'mouse' });
    expect(screen.getByTestId('ring-tooltip').textContent).toContain('₹');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'eye' }));
    });
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
    expect(document.body.outerHTML).not.toMatch(/₹\s?\d/);
  });

  it('keeps the focus ring on a focused slice when balances hide by themselves', async () => {
    sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
    render(
      <BalanceVisibilityProvider check={async () => ({ ok: true })}>
        <HideButton />
        <CategoryBreakdown shares={shares} />
      </BalanceVisibilityProvider>,
    );
    const ppf = screen.getByRole('img', { name: /^PPF/ });
    act(() => ppf.focus());
    expect(document.activeElement).toBe(ppf);
    // A hide with no focus move, as the 15 minute expiry does.
    await act(async () => {
      screen.getByTestId('hide-now').dispatchEvent(new Event('hide'));
    });
    const after = screen.getByRole('img', { name: /^PPF/ });
    expect(document.activeElement).toBe(after);
    expect(after.getAttribute('stroke')).not.toBe('none');
    expect(screen.queryByTestId('ring-tooltip')).toBeNull();
  });

  it('puts no amount anywhere in the page, with the tooltip closed or open', () => {
    const { container } = renderRing();
    const check = () => {
      const html = document.body.outerHTML;
      for (const trace of traces) expect(html, trace).not.toContain(trace);
      expect(html).not.toMatch(/₹\s?\d/);
    };
    check();
    const legendRows = [...container.querySelectorAll('[data-testid="ring-legend-row"]')];
    expect(legendRows).toHaveLength(shares.length);
    for (const row of legendRows) expect(row.textContent).toContain(MASKED_BALANCE);
    for (const slice of slices()) {
      fireEvent.pointerEnter(slice, { pointerType: 'mouse' });
      check();
    }
    for (const row of container.querySelectorAll('[data-testid="ring-legend-row"]')) {
      fireEvent.click(row);
      check();
    }
  });
});
