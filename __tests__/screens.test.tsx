/**
 * The Look 2 screens: Home with its member ticks, the eye masking, the
 * values form with no person picker, the menu, and Settings > Family.
 * Data calls run against the fake Supabase with the made-up families, and
 * the data-layer functions are wrapped so each test can see what was called.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';

const push = vi.fn();
const replace = vi.fn();
// One router object, as Next gives, so effects keyed on it do not rerun.
const router = { push, replace };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));

const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));

vi.mock('@/lib/db/members', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/members')>();
  return {
    ...actual,
    inviteMember: vi.fn(actual.inviteMember),
    invitePlaceholder: vi.fn(actual.invitePlaceholder),
    revokeMember: vi.fn(actual.revokeMember),
    restoreMember: vi.fn(actual.restoreMember),
    setMemberLevel: vi.fn(actual.setMemberLevel),
    leaveFamily: vi.fn(actual.leaveFamily),
    claimPlaceholder: vi.fn(actual.claimPlaceholder),
  };
});

vi.mock('@/lib/db/values', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/values')>();
  return { ...actual, saveMyDayValues: vi.fn(actual.saveMyDayValues) };
});

vi.mock('@/lib/features', () => ({ FEATURES: { dayWise: false } }));

import {
  BALANCE_VISIBILITY_STORAGE_KEY,
  BalanceVisibilityProvider,
  MASKED_BALANCE,
  MASKED_BALANCE_COMPACT,
} from '@/components/balance-visibility';
import { HomeView } from '@/components/home-view';
import { TrendCard, TrendTooltip, chartSpacing, fitZoom, zoomAfter } from '@/components/trend-card';
import { CategoryBreakdown } from '@/components/category-breakdown';
import { HeaderMenu } from '@/components/header-menu';
import { SettingsShell } from '@/components/settings/settings-shell';
import { FamilySettings } from '@/components/settings/family-settings';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import type { FamilyMember } from '@/lib/db/members';
import * as members from '@/lib/db/members';
import * as values from '@/lib/db/values';
import type { CategoryValue } from '@/lib/db/values';
import { categoryBreakdown, familySeries, familyTotal, groupByMember, latestTotal, seriesFrom } from '@/lib/home-data';
import { readUnticked, writeUnticked } from '@/lib/member-ticks';
import { formatInr } from '@/lib/money';
import { bucketize } from '@/lib/trend-buckets';

const FAMILY = '00000000-0000-4000-8000-0000000000f1';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const C = '00000000-0000-4000-8000-0000000000c1';

const rows: CategoryValue[] = [
  { memberId: A, date: '2026-10-01', category: 'bank_balance', valuePaise: 1_00_000_00 },
  { memberId: A, date: '2026-10-01', category: 'ppf', valuePaise: 50_000_00 },
  { memberId: A, date: '2026-11-01', category: 'bank_balance', valuePaise: 1_20_000_00 },
  { memberId: A, date: '2026-11-01', category: 'ppf', valuePaise: 55_000_00 },
  { memberId: B, date: '2026-10-15', category: 'fixed_deposits', valuePaise: 2_00_000_00 },
  { memberId: C, date: '2026-09-01', category: 'epf', valuePaise: 3_33_333_00 },
];

const people: FamilyMember[] = [
  { id: A, displayName: 'Asha', level: 'admin', status: 'active', userId: 'user-asha', invitedEmail: 'asha@example.com' },
  { id: B, displayName: 'Ravi', level: 'member', status: 'active', userId: 'user-ravi', invitedEmail: 'ravi@example.com' },
  { id: C, displayName: 'Meera', level: 'member', status: 'placeholder', userId: null, invitedEmail: null },
];

const membership = { memberId: A, familyId: FAMILY, familyName: 'The Test family', displayName: 'Asha', level: 'admin' as const };

function showBalances() {
  sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
}

function renderShown(ui: ReactElement) {
  return render(<BalanceVisibilityProvider>{ui}</BalanceVisibilityProvider>);
}

/** Every rupee amount with a digit in it: ₹1,75,000 or ₹1.8L. */
const RUPEE_DIGITS = /₹\s?-?[\d.,]+/;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  push.mockReset();
  replace.mockReset();
  session.db = null;
  session.user = { id: 'user-asha', email: 'asha@example.com' };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('home totals', () => {
  const history = groupByMember(rows);

  it('adds up the latest saved day of each ticked member', () => {
    const all = new Set([A, B, C]);
    expect(familyTotal(history, all)).toBe(latestTotal(history, A) + latestTotal(history, B) + latestTotal(history, C));
    expect(familyTotal(history, all)).toBe(1_75_000_00 + 2_00_000_00 + 3_33_333_00);
  });

  it('drops an unticked member from the total, the trend and the categories', () => {
    const withoutC = new Set([A, B]);
    expect(familyTotal(history, withoutC)).toBe(1_75_000_00 + 2_00_000_00);
    expect(familySeries(history, withoutC).every((p) => p.totalPaise <= 3_75_000_00)).toBe(true);
    expect(categoryBreakdown(history, withoutC).map((s) => s.category)).not.toContain('epf');
  });

  it('carries a member forward from their last saved day', () => {
    const series = familySeries(history, new Set([A, B]));
    // On 15 Oct, Asha still has her 1 Oct values and Ravi saves his first.
    expect(series.find((p) => p.date === '2026-10-15')?.totalPaise).toBe(1_50_000_00 + 2_00_000_00);
  });
});

describe('member ticks on this device', () => {
  it('keeps only member ids, and an empty list leaves no key', () => {
    writeUnticked(FAMILY, new Set([B, 'not an id', '₹ 5,00,000']));
    const stored = localStorage.getItem(`pf-home-unticked:${FAMILY}`);
    expect(JSON.parse(stored ?? '[]')).toEqual([B]);
    expect(stored).not.toMatch(/₹|\d{2},\d/);
    expect(readUnticked(FAMILY)).toEqual(new Set([B]));
    writeUnticked(FAMILY, new Set());
    expect(localStorage.getItem(`pf-home-unticked:${FAMILY}`)).toBeNull();
  });
});

describe('HomeView', () => {
  const history = groupByMember(rows);

  it('shows a total equal to the sum of the ticked members', () => {
    showBalances();
    renderShown(<HomeView membership={membership} members={people} history={history} />);
    const total = screen.getByRole('region', { name: 'The Test family' });
    expect(total).toHaveTextContent(formatInr(1_75_000_00 + 2_00_000_00 + 3_33_333_00));
    expect(screen.getByText('3 of 3 included')).toBeInTheDocument();
  });

  it('takes a member out of the total when they are unticked, and remembers it', () => {
    showBalances();
    const { unmount } = renderShown(<HomeView membership={membership} members={people} history={history} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include Meera in the total' }));
    const total = screen.getByRole('region', { name: 'The Test family' });
    expect(total).toHaveTextContent(formatInr(1_75_000_00 + 2_00_000_00));
    expect(screen.getByText('2 of 3 included')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Include Meera in the total' })).not.toBeChecked();
    unmount();
    // A new visit on the same device keeps Meera out.
    renderShown(<HomeView membership={membership} members={people} history={history} />);
    expect(screen.getByRole('checkbox', { name: 'Include Meera in the total' })).not.toBeChecked();
    expect(screen.getByRole('region', { name: 'The Test family' })).toHaveTextContent(formatInr(3_75_000_00));
  });

  it('says to tick someone when every member is unticked', () => {
    showBalances();
    renderShown(<HomeView membership={membership} members={people} history={history} />);
    for (const name of ['Asha', 'Ravi', 'Meera']) {
      fireEvent.click(screen.getByRole('checkbox', { name: `Include ${name} in the total` }));
    }
    expect(screen.getByText('Tick a member to see their total.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'The Test family' })).toHaveTextContent(formatInr(0));
  });

  it('masks every amount while balances are hidden', () => {
    renderShown(<HomeView membership={membership} members={people} history={history} />);
    const main = screen.getByRole('main');
    expect(main.textContent).not.toMatch(RUPEE_DIGITS);
    expect(main.textContent).toContain(MASKED_BALANCE);
    // Shares of the total would give the amounts away, so they hide too.
    expect(main.textContent).not.toMatch(/\d+%/);
  });

  it('offers to add values when nobody has saved any', () => {
    renderShown(<HomeView membership={membership} members={people} history={new Map()} />);
    expect(screen.getByText('No balances yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add my values' })).toHaveAttribute('href', '/values');
  });
});

describe('the eye masks chart text', () => {
  const points = [
    { date: '2026-09-01', totalPaise: 4_00_000_00 },
    { date: '2026-10-01', totalPaise: 5_00_000_00 },
    { date: '2026-11-01', totalPaise: 6_00_000_00 },
  ];
  let restore: () => void;

  beforeEach(() => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
    restore = () => {
      if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original);
    };
  });
  afterEach(() => restore());

  it('draws masked axis ticks while hidden and real ones once shown', () => {
    const { container, unmount } = renderShown(
      <TrendCard points={points} range="3m" onRangeChange={() => {}} subject="Family total" />,
    );
    const ticks = () => [...container.querySelectorAll('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value')].map((n) => n.textContent);
    expect(ticks().length).toBeGreaterThan(0);
    expect(ticks().every((text) => text === MASKED_BALANCE_COMPACT)).toBe(true);
    expect(container.textContent).not.toMatch(RUPEE_DIGITS);
    unmount();

    showBalances();
    const shown = renderShown(<TrendCard points={points} range="3m" onRangeChange={() => {}} subject="Family total" />);
    const real = [...shown.container.querySelectorAll('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value')].map((n) => n.textContent);
    expect(real.some((text) => RUPEE_DIGITS.test(text ?? ''))).toBe(true);
  });

  it('reads points with the arrow keys, with the amount masked while hidden', () => {
    const { unmount } = renderShown(<TrendCard points={points} range="3m" onRangeChange={() => {}} subject="Family total" />);
    const scroller = screen.getByTestId('trend-scroller');
    fireEvent.keyDown(scroller, { key: 'End' });
    expect(screen.getByTestId('trend-point').textContent).toMatch(/: Hidden$/);
    fireEvent.keyDown(scroller, { key: 'Home' });
    expect(screen.getByTestId('trend-point').textContent).not.toMatch(RUPEE_DIGITS);
    unmount();

    showBalances();
    renderShown(<TrendCard points={points} range="3m" onRangeChange={() => {}} subject="Family total" />);
    fireEvent.keyDown(screen.getByTestId('trend-scroller'), { key: 'ArrowLeft' });
    expect(screen.getByTestId('trend-point').textContent).toMatch(RUPEE_DIGITS);
  });

  it('masks the tooltip amount while hidden', () => {
    const [point] = bucketize([{ date: new Date(2026, 9, 1), totalBalance: 5_00_000_00 }], 'day');
    const { container, unmount } = renderShown(<TrendTooltip active payload={[{ payload: point }]} level="day" />);
    expect(container.textContent).toContain(MASKED_BALANCE);
    expect(container.textContent).not.toMatch(RUPEE_DIGITS);
    unmount();
    showBalances();
    const shown = renderShown(<TrendTooltip active payload={[{ payload: point }]} level="day" />);
    expect(shown.container.textContent).toContain(formatInr(5_00_000_00));
  });

  it('masks the ring centre and the legend amounts while hidden, and keeps the split', () => {
    const shares = categoryBreakdown(groupByMember(rows), new Set([A, B, C]));
    const { container } = renderShown(<CategoryBreakdown shares={shares} />);
    expect(container.textContent).not.toMatch(RUPEE_DIGITS);
    expect(container.textContent).toContain(MASKED_BALANCE_COMPACT);
    // The legend text still masks its percents, and no tooltip is open. The ring keeps its
    // slices, and its label names only a percent.
    expect(container.textContent).not.toMatch(/\d+%/);
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toMatch(/^Share by category\. Largest is .+ at (\d+|<1)%\.$/);
    expect(container.querySelectorAll('path[role="img"]').length).toBeGreaterThan(0);
  });
});

describe('series for a range', () => {
  const series = [
    { date: '2026-01-10', totalPaise: 100 },
    { date: '2026-03-05', totalPaise: 300 },
  ];

  it('opens with the balance carried in and runs to today', () => {
    expect(seriesFrom(series, '2026-02-01', '2026-04-01')).toEqual([
      { date: '2026-02-01', totalPaise: 100 },
      { date: '2026-03-05', totalPaise: 300 },
      { date: '2026-04-01', totalPaise: 300 },
    ]);
  });

  it('still draws a flat line when nothing was saved inside the range', () => {
    const points = seriesFrom(series, '2026-03-10', '2026-04-10');
    expect(points).toEqual([
      { date: '2026-03-10', totalPaise: 300 },
      { date: '2026-04-10', totalPaise: 300 },
    ]);
  });

  it('adds nothing when the last save is today, and nothing before the first save', () => {
    expect(seriesFrom(series, '2026-01-01', '2026-03-05')).toEqual(series);
    expect(seriesFrom([], '2026-01-01', '2026-03-05')).toEqual([]);
  });
});

describe('trend fit', () => {
  const daysBack = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ date: new Date(2026, 0, 1 + i), totalBalance: 1000 + i }));

  it('opens 1Y on a phone at months, and 3M on a desktop at weeks', () => {
    expect(fitZoom(231, 366).level).toBe('month');
    expect(fitZoom(722, 92).level).toBe('week');
    expect(fitZoom(722, 1827).level).toBe('year');
  });

  it('fits a real bucketed series into the card at phone and desktop widths', () => {
    for (const plotWidth of [231, 722]) {
      for (const span of [31, 92, 366]) {
        const zoom = fitZoom(plotWidth, span);
        const points = bucketize(daysBack(span), zoom.level);
        expect(points.length).toBeGreaterThanOrEqual(2);
        expect(points.length * chartSpacing(zoom, plotWidth, points.length)).toBeCloseTo(plotWidth, 6);
      }
    }
  });

  it('never groups more coarsely on zoom in, or more finely on zoom out', () => {
    const fitted = fitZoom(231, 366);
    expect(zoomAfter(fitted, fitted.pxPerDay * 1.25, fitted).level).toBe('month');
    // Forced coarse, a zoom out whose scale alone would pick weeks keeps months.
    expect(zoomAfter({ pxPerDay: 10, level: 'month' }, 9, null).level).toBe('month');
  });

  it('comes back to the fit after minus then plus on a phone', () => {
    const fitted = fitZoom(231, 92);
    expect(fitted.level).toBe('week');
    const out = zoomAfter(fitted, fitted.pxPerDay / 1.6, fitted);
    expect(out.level).toBe('month');
    expect(zoomAfter(out, fitted.pxPerDay, fitted)).toBe(fitted);
    // A pinch in from the fit that passes above it never groups coarser than the fit.
    expect(zoomAfter(out, fitted.pxPerDay * 1.1, fitted).level).toBe('week');
  });

  it('keeps the fitted chart inside the card so the y axis stays in view', () => {
    const plotWidth = 802 - 80;
    for (const spanDays of [31, 92, 366, 1827]) {
      const zoom = fitZoom(plotWidth, spanDays);
      // Partial buckets at both ends make one more bucket than the span divides into.
      for (const count of [Math.ceil(spanDays / 7) + 1, Math.ceil(spanDays / 30) + 1, 3]) {
        expect(count * chartSpacing(zoom, plotWidth, count)).toBeLessThanOrEqual(plotWidth + 1e-6);
      }
    }
  });
});

describe('header menu', () => {
  it('lists refresh, settings, the theme and log out, with Day-wise held back by its flag', async () => {
    render(<HeaderMenu />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /Refresh balances/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Settings/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Log out/ })).toBeInTheDocument();
    expect(within(menu).getAllByRole('menuitemradio').map((n) => n.getAttribute('aria-label') ?? n.textContent)).toHaveLength(3);
    expect(within(menu).queryByRole('menuitem', { name: /Day-wise/ })).toBeNull();
  });
});

async function fakeSignedInAs(email: string, seed = previewSeed) {
  const fake = new FakeSupabase(memoryStorage(), seed);
  const { data, error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email };
  return fake;
}

describe('add or edit my values', () => {
  it('has no person picker and saves only for the signed-in person', async () => {
    await fakeSignedInAs('asha@example.com');
    showBalances();
    const { default: ValuesPage } = await import('@/app/values/page');
    renderShown(<ValuesPage />);
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByText('Ravi')).toBeNull();
    expect(screen.queryByText('Meera')).toBeNull();

    const bank = screen.getByLabelText('Bank balance');
    fireEvent.change(bank, { target: { value: '12345' } });
    fireEvent.click(save);
    await waitFor(() => expect(values.saveMyDayValues).toHaveBeenCalledTimes(1));
    const [, userId, , saved] = vi.mocked(values.saveMyDayValues).mock.calls[0];
    expect(userId).toBe(session.user?.id);
    expect(saved.bank_balance).toBe(12345_00);
    expect(localStorage.length).toBe(0);
  });

  it('flags a box it cannot read only after Save, and focuses it', async () => {
    await fakeSignedInAs('asha@example.com');
    showBalances();
    const { default: ValuesPage } = await import('@/app/values/page');
    renderShown(<ValuesPage />);
    const save = await screen.findByRole('button', { name: 'Save' });
    const bank = screen.getByLabelText('Bank balance');
    fireEvent.change(bank, { target: { value: '12x' } });
    expect(bank).not.toHaveAttribute('aria-invalid');
    fireEvent.click(save);
    expect(bank).toHaveAttribute('aria-invalid', 'true');
    expect(bank).toHaveFocus();
    expect(document.getElementById(bank.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Enter rupees');
    expect(values.saveMyDayValues).not.toHaveBeenCalled();
    fireEvent.change(bank, { target: { value: '12' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the form closed while balances are hidden', async () => {
    await fakeSignedInAs('asha@example.com');
    const { default: ValuesPage } = await import('@/app/values/page');
    renderShown(<ValuesPage />);
    expect(await screen.findByText('Your values are hidden')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bank balance')).toBeNull();
  });
});

function renderFamily() {
  return renderShown(
    <SettingsShell selected="family">
      <FamilySettings />
    </SettingsShell>,
  );
}

function rowFor(name: string): HTMLElement {
  const label = screen.getByRole('list', { name: 'People in the family' });
  const item = within(label)
    .getAllByRole('listitem')
    .find((li) => within(li).queryByText(name, { exact: true }));
  if (!item) throw new Error(`no row for ${name}`);
  return item;
}

describe('settings > family as an admin', () => {
  it('shows each status as a chip', async () => {
    await fakeSignedInAs('asha@example.com', () => previewSeed({ history: true }));
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    expect(within(rowFor('Ravi')).getByText('Active')).toBeInTheDocument();
    expect(within(rowFor('Neha')).getByText('Invited')).toBeInTheDocument();
    expect(within(rowFor('Meera')).getByText('No account yet')).toBeInTheDocument();
    expect(within(rowFor('Arjun')).getByText('Revoked')).toBeInTheDocument();
    expect(within(rowFor('Zoya')).getByText('Declined')).toBeInTheDocument();
  });

  it('offers a level change on active members only', async () => {
    await fakeSignedInAs('asha@example.com', () => previewSeed({ history: true }));
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    expect(within(rowFor('Ravi')).getByRole('button', { name: 'Make admin: Ravi' })).toBeInTheDocument();
    for (const name of ['Neha', 'Kabir', 'Arjun', 'Zoya', 'Meera']) {
      expect(within(rowFor(name)).queryByRole('button', { name: /^Make (admin|member):/ })).toBeNull();
    }
  });

  it('invites by email with a name and a level', async () => {
    await fakeSignedInAs('asha@example.com');
    renderFamily();
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'tara@example.com' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Tara' } });
    fireEvent.click(screen.getByRole('button', { name: 'Admin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() => expect(members.inviteMember).toHaveBeenCalledTimes(1));
    expect(vi.mocked(members.inviteMember).mock.calls[0].slice(1)).toEqual([
      PREVIEW_IDS.sharma,
      { email: 'tara@example.com', displayName: 'Tara', level: 'admin' },
    ]);
    expect(await screen.findByText('Tara')).toBeInTheDocument();
  });

  it('changes a level, removes after a confirmation, and invites again', async () => {
    await fakeSignedInAs('asha@example.com');
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });

    fireEvent.click(within(rowFor('Ravi')).getByRole('button', { name: 'Make admin: Ravi' }));
    await waitFor(() => expect(members.setMemberLevel).toHaveBeenCalledWith(session.db, PREVIEW_IDS.raviMember, 'admin'));

    fireEvent.click(within(rowFor('Ravi')).getByRole('button', { name: 'Remove: Ravi' }));
    const dialog = await screen.findByRole('dialog');
    expect(members.revokeMember).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(members.revokeMember).toHaveBeenCalledWith(session.db, PREVIEW_IDS.raviMember));
    await waitFor(() => expect(within(rowFor('Ravi')).getByText('Revoked')).toBeInTheDocument());

    fireEvent.click(within(rowFor('Ravi')).getByRole('button', { name: 'Invite again: Ravi' }));
    await waitFor(() => expect(members.restoreMember).toHaveBeenCalledWith(session.db, PREVIEW_IDS.raviMember));
  });

  it('adds an email to a placeholder', async () => {
    await fakeSignedInAs('asha@example.com');
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    fireEvent.click(within(rowFor('Meera')).getByRole('button', { name: 'Add email: Meera' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'meera@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    await waitFor(() =>
      expect(members.invitePlaceholder).toHaveBeenCalledWith(session.db, PREVIEW_IDS.meeraPlaceholder, 'meera@example.com'),
    );
  });

  it('keeps the Add email dialog open with the error and the typed email when the invite fails', async () => {
    await fakeSignedInAs('asha@example.com');
    vi.mocked(members.invitePlaceholder).mockResolvedValueOnce({ ok: false, error: 'duplicate' });
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    fireEvent.click(within(rowFor('Meera')).getByRole('button', { name: 'Add email: Meera' }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText('Email');
    fireEvent.change(input, { target: { value: 'ravi@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This email is already in your family.');
    expect(input).toHaveValue('ravi@example.com');
    expect(input).toHaveFocus();
  });
});

describe('settings > family: an admin takes over their own old history', () => {
  it('moves the admin onto the placeholder after a confirmation, as the history migration needs', async () => {
    await fakeSignedInAs('kiran@example.com', () => previewSeed({ history: true }));
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    expect(within(rowFor('kiran')).getByText('(you)')).toBeInTheDocument();
    fireEvent.click(within(rowFor('Kiran Menon')).getByRole('button', { name: 'This is me: Kiran Menon' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Is Kiran Menon you?')).toBeInTheDocument();
    expect(members.claimPlaceholder).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, this is me' }));
    await waitFor(() => expect(members.claimPlaceholder).toHaveBeenCalledWith(session.db, PREVIEW_IDS.kiranPlaceholder));
    await waitFor(() => expect(within(rowFor('Kiran Menon')).getByText('(you)')).toBeInTheDocument());
    expect(within(rowFor('Kiran Menon')).getByText('Active')).toBeInTheDocument();
    expect(within(rowFor('Kiran Menon')).queryByRole('button', { name: /^This is me:/ })).toBeNull();
    expect(screen.queryByText('kiran', { exact: true })).toBeNull();
    expect(await screen.findByRole('status')).toHaveTextContent('You are now Kiran Menon. Their history is yours.');
  });

  it('says why and changes nothing when the admin already has values of their own', async () => {
    await fakeSignedInAs('asha@example.com');
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    fireEvent.click(within(rowFor('Meera')).getByRole('button', { name: 'This is me: Meera' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, this is me' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This works only while your own row has nothing saved. Nothing was changed.');
    expect(within(rowFor('Meera')).getByText('No account yet')).toBeInTheDocument();
    expect(within(rowFor('Asha')).getByText('(you)')).toBeInTheDocument();
  });
});

describe('settings > family as a member', () => {
  it('hides every admin control and can leave', async () => {
    await fakeSignedInAs('ravi@example.com');
    renderFamily();
    await screen.findByRole('list', { name: 'People in the family' });
    expect(screen.queryByRole('heading', { name: 'Invite someone' })).toBeNull();
    expect(screen.queryByLabelText('Email')).toBeNull();
    for (const action of ['Remove', 'Make admin', 'Make member', 'Invite again', 'Cancel invite', 'Add email', 'This is me']) {
      expect(screen.queryByRole('button', { name: new RegExp(`^${action}:`) })).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Leave family' }));
    const dialog = await screen.findByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Leave family' }));
    });
    await waitFor(() => expect(members.leaveFamily).toHaveBeenCalledWith(session.db, session.user?.id));
  });
});
