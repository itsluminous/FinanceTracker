/**
 * The Day-wise page: the day list, one person at a time, edit for the
 * signed-in person only, the checks on what they type, the unsaved-change
 * prompt, categories set by holdings, the save call and the eye masking.
 * Data calls run against the fake Supabase with the made-up families.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/day-wise',
  useSearchParams: () => search,
}));

vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));

const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));

vi.mock('@/lib/db/values', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/values')>();
  return { ...actual, saveMyDayValues: vi.fn(actual.saveMyDayValues) };
});
vi.mock('@/lib/db/day-values', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/day-values')>();
  return { ...actual, readDayValues: vi.fn(actual.readDayValues), listValueDates: vi.fn(actual.listValueDates) };
});

import { BALANCE_VISIBILITY_STORAGE_KEY, BalanceVisibilityProvider } from '@/components/balance-visibility';
import { HeaderMenu } from '@/components/header-menu';
import DayWisePage from '@/app/day-wise/page';
import { checkEdits, dayPeople, groupByMonth, readAmount, startInputs } from '@/lib/day-wise';
import * as dayValues from '@/lib/db/day-values';
import * as values from '@/lib/db/values';
import { FakeSupabase, memoryStorage, type FakeState } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, PREVIEW_REFRESH_DATE, previewSeed } from '@/lib/dev-preview/preview-data';
import { FEATURES } from '@/lib/features';
import { leaveThen } from '@/lib/leave-guard';
import { formatInrExact } from '@/lib/money';
import type { Db } from '@/lib/db/types';

/** Every rupee amount with a digit in it. */
const RUPEE_DIGITS = /₹\s?-?[\d.,]+/;

function showBalances() {
  sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 10 * 60 * 1000 }));
}

async function signIn(email: string, seed: () => FakeState = () => previewSeed({ history: true })) {
  const fake = new FakeSupabase(memoryStorage(), seed);
  const { data, error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email };
  return fake;
}

function renderPage() {
  return render(
    <BalanceVisibilityProvider>
      <DayWisePage />
    </BalanceVisibilityProvider>,
  );
}

/** Distinct days with any category or holding value in the Sharma family, newest first. */
function sharmaDays(state: FakeState): string[] {
  const sharma = new Set(state.family_members.filter((m) => m.family_id === PREVIEW_IDS.sharma).map((m) => m.id));
  const days = new Set<string>();
  for (const v of state.category_values) if (sharma.has(v.member_id)) days.add(v.value_date);
  for (const v of state.holding_values ?? []) if (sharma.has(v.member_id)) days.add(v.value_date);
  return [...days].sort().reverse();
}

async function daySelect() {
  return (await screen.findByLabelText('Day')) as HTMLSelectElement;
}

async function waitForDay() {
  await waitFor(() => expect(screen.queryByText(/^Loading /)).toBeNull());
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  push.mockReset();
  replace.mockReset();
  search = new URLSearchParams();
  session.db = null;
  session.user = null;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('day-wise logic', () => {
  it('groups newest-first days by month, keeping their order', () => {
    expect(groupByMonth(['2026-12-12', '2026-12-05', '2026-11-28', '2026-10-03'])).toEqual([
      { month: '2026-12', dates: ['2026-12-12', '2026-12-05'] },
      { month: '2026-11', dates: ['2026-11-28'] },
      { month: '2026-10', dates: ['2026-10-03'] },
    ]);
  });

  it('reads a point with nothing after it as a whole number while typing', () => {
    expect(readAmount('12.')).toEqual({ paise: 1200 });
    expect(readAmount('.')).toEqual({ error: 'notNumber' });
  });

  it('reads rupees and names what is wrong with a box', () => {
    expect(readAmount('')).toEqual({ paise: 0 });
    expect(readAmount('18,45,000.00')).toEqual({ paise: 1_84_500_000 });
    expect(readAmount('₹ 340000.5')).toEqual({ paise: 34_000_050 });
    expect(readAmount('.25')).toEqual({ paise: 25 });
    expect(readAmount('-5000')).toEqual({ error: 'negative' });
    expect(readAmount('340000.555')).toEqual({ error: 'decimals' });
    expect(readAmount('12abc')).toEqual({ error: 'notNumber' });
    expect(readAmount('1.2.3')).toEqual({ error: 'notNumber' });
    expect(readAmount('.')).toEqual({ error: 'notNumber' });
    expect(readAmount('99999999999999999999')).toEqual({ error: 'tooBig' });
  });

  it('never puts a category set by holdings into a save', () => {
    const categories = {
      bank_balance: { categoryPaise: 100, holdingsPaise: 5000, effectivePaise: 5000, editable: false },
      ppf: { categoryPaise: 2000, holdingsPaise: null, effectivePaise: 2000, editable: true },
    };
    const inputs = startInputs(categories);
    expect(inputs.bank_balance).toBeUndefined();
    expect(inputs.ppf).toBe('20');
    const check = checkEdits(categories, { ...inputs, bank_balance: '999', ppf: '25', nps: '' });
    expect(check.changes).toEqual({ ppf: 2500 });
    expect(check.dirty).toBe(1);
  });

  it('puts the signed-in person first and leaves out invitees with no values', () => {
    const members = [
      { id: 'a', displayName: 'Asha', status: 'active' },
      { id: 'r', displayName: 'Ravi', status: 'active' },
      { id: 'm', displayName: 'Meera', status: 'placeholder' },
      { id: 'k', displayName: 'Kabir', status: 'invited' },
    ];
    expect(dayPeople(members, 'r', new Set(['m'])).map((p) => p.name)).toEqual(['Ravi', 'Asha', 'Meera']);
  });
});

describe('day-wise menu item', () => {
  it('is on and sits between Refresh balances and Settings', async () => {
    expect(FEATURES.dayWise).toBe(true);
    render(<HeaderMenu />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((n) => n.textContent);
    expect(items).toEqual(['Refresh balances', 'Day-wise data', 'Settings', 'Log out']);
    expect(within(menu).getByRole('menuitem', { name: 'Day-wise data' })).toHaveAttribute('href', '/day-wise');
  });
});

describe('day-wise page', () => {
  it('lists only days with values, newest first, grouped by month', async () => {
    const fake = await signIn('asha@example.com');
    renderPage();
    const select = await daySelect();
    const listed = Array.from(select.options).map((o) => o.value);
    const days = sharmaDays(fake.snapshot());
    expect(listed.length).toBe(60);
    expect(listed).toEqual(days.slice(0, 60));
    expect(select.value).toBe(days[0]);
    expect(within(select).getAllByRole('group').map((g) => g.getAttribute('label'))[0]).toBe('December 2026');
    // A day nobody saved is not offered.
    expect(listed).not.toContain('2026-12-13');
    // Older days come a page at a time.
    fireEvent.click(screen.getByRole('button', { name: 'Show older days' }));
    await waitFor(() => expect((screen.getByLabelText('Day') as HTMLSelectElement).options.length).toBe(days.length));
    expect(Array.from((screen.getByLabelText('Day') as HTMLSelectElement).options).map((o) => o.value)).toEqual(days);
  });

  it('loads the picked day and shows one person at a time, the signed-in person first', async () => {
    const fake = await signIn('asha@example.com');
    showBalances();
    renderPage();
    const select = await daySelect();
    await waitForDay();
    const people = within(screen.getAllByRole('group', { name: 'People' })[0]).getAllByRole('radio');
    expect((people[0] as HTMLInputElement).checked).toBe(true);
    expect(people[0].closest('label')).toHaveTextContent('Asha');
    // The name and "(you)" read as two words, in the radio and the card heading.
    expect(people[0]).toHaveAccessibleName(expect.stringMatching(/^Asha \(you\) /));
    expect(screen.getByRole('heading', { name: 'Asha (you)' })).toBeInTheDocument();

    fireEvent.change(select, { target: { value: '2026-11-01' } });
    await waitFor(() => expect(dayValues.readDayValues).toHaveBeenLastCalledWith(expect.anything(), expect.any(Array), '2026-11-01'));
    await waitForDay();
    expect(replace).toHaveBeenLastCalledWith('/day-wise?date=2026-11-01', { scroll: false });

    const ravi = fake
      .snapshot()
      .category_values.filter((v) => v.member_id === PREVIEW_IDS.raviMember && v.value_date === '2026-11-01');
    const raviTotal = ravi.reduce((s, v) => s + v.value_paise, 0);
    fireEvent.click(within(screen.getAllByRole('group', { name: 'People' })[0]).getByRole('radio', { name: /Ravi/ }));
    const card = await screen.findByRole('region', { name: 'Ravi' });
    expect(card).toHaveTextContent(formatInrExact(raviTotal));
    expect(within(card).getByText('Only Ravi can change these values.')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Edit my values' })).toBeNull();
  });

  it('offers edit only for the signed-in person and saves only their own values for the picked day', async () => {
    const fake = await signIn('asha@example.com');
    showBalances();
    renderPage();
    const select = await daySelect();
    fireEvent.change(select, { target: { value: '2026-11-01' } });
    await waitForDay();
    expect(screen.getAllByRole('button', { name: 'Edit my values' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    // All 20 categories, as boxes.
    const box = await screen.findByLabelText('PPF');
    expect(screen.getAllByRole('textbox')).toHaveLength(20);
    fireEvent.change(box, { target: { value: '1,23,456.78' } });
    fireEvent.change(screen.getByLabelText('Bank balance'), { target: { value: '' } });
    const before = fake.snapshot().category_values.filter((v) => v.member_id !== PREVIEW_IDS.ashaMember);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/^Saved 2 changes for 1 Nov 2026\.$/);
    expect(values.saveMyDayValues).toHaveBeenCalledTimes(1);
    expect(values.saveMyDayValues).toHaveBeenCalledWith(session.db, PREVIEW_IDS.asha, '2026-11-01', { ppf: 12_345_678, bank_balance: 0 }, expect.any(String));
    const after = fake.snapshot().category_values;
    expect(after.find((v) => v.member_id === PREVIEW_IDS.ashaMember && v.value_date === '2026-11-01' && v.category === 'ppf')?.value_paise).toBe(12_345_678);
    // A cleared category is kept as a 0 row, so it stays cleared on later days.
    expect(after.find((v) => v.member_id === PREVIEW_IDS.ashaMember && v.value_date === '2026-11-01' && v.category === 'bank_balance')?.value_paise).toBe(0);
    // Nobody else's values moved.
    expect(after.filter((v) => v.member_id !== PREVIEW_IDS.ashaMember)).toEqual(before);
    // Back to read only.
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('checks every box on Save and lists the problems, without saving', async () => {
    await signIn('asha@example.com');
    showBalances();
    renderPage();
    await daySelect();
    await waitForDay();
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    fireEvent.change(await screen.findByLabelText('ESOPs'), { target: { value: '-5000' } });
    fireEvent.change(screen.getByLabelText('PPF'), { target: { value: '340000.555' } });
    fireEvent.change(screen.getByLabelText('NPS'), { target: { value: 'ten' } });
    // Nothing is flagged while typing, but the bar counts every changed box.
    expect(screen.getByLabelText('ESOPs')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('region', { name: 'Save or cancel your changes' })).toHaveTextContent('3 changes');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const summary = await screen.findByRole('region', { name: '3 values need a fix before you can save' });
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent('3 values need a fix before you can save');
    expect(within(summary).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'ESOPs: Enter 0 or more. A value cannot be below zero.',
      'NPS: Enter a number, such as 12,500.50.',
      'PPF: Use up to 2 digits after the point, such as 3,40,000.55.',
    ]);
    const esops = screen.getByLabelText('ESOPs');
    expect(esops).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(esops.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Enter 0 or more');
    expect(values.saveMyDayValues).not.toHaveBeenCalled();
    // Fixing them clears the list.
    fireEvent.change(esops, { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText('PPF'), { target: { value: '340000.55' } });
    fireEvent.change(screen.getByLabelText('NPS'), { target: { value: '10' } });
    await waitFor(() => expect(screen.queryByRole('region', { name: /need a fix/ })).toBeNull());
  });

  it('keeps the changes and says so when a save fails', async () => {
    const fake = await signIn('asha@example.com');
    fake.configure({ failRpc: ['save_category_values'] });
    showBalances();
    renderPage();
    await daySelect();
    await waitForDay();
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    fireEvent.change(await screen.findByLabelText('PPF'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const message = await screen.findByText('We could not save your changes. They are still here.');
    expect(message.closest('[tabindex="-1"]')).toHaveFocus();
    expect(screen.getByLabelText('PPF')).toHaveValue('500');
  });

  it('asks before Cancel, another day, another person, a link or the menu drop unsaved changes', async () => {
    await signIn('asha@example.com');
    showBalances();
    renderPage();
    const select = await daySelect();
    await waitForDay();
    const first = select.value;
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    fireEvent.change(await screen.findByLabelText('PPF'), { target: { value: '777' } });

    // Cancel.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    expect(dialog).toHaveTextContent('You changed 1 value for 12 Dec 2026. It is not saved yet.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText('PPF')).toHaveValue('777');

    // Another day.
    fireEvent.change(select, { target: { value: select.options[1].value } });
    await screen.findByRole('alertdialog');
    expect(select.value).toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // Another person.
    fireEvent.click(within(screen.getAllByRole('group', { name: 'People' })[0]).getByRole('radio', { name: /Ravi/ }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // Back, a link.
    fireEvent.click(screen.getByRole('link', { name: 'Back' }));
    await screen.findByRole('alertdialog');
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // The browser's Back button.
    expect(window.history.state?.dayWiseGuard).toBe(true);
    act(() => window.history.back());
    await screen.findByRole('alertdialog');
    // The guard is back at once, so a second Back while the prompt is open asks too.
    expect(window.history.state?.dayWiseGuard).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText('PPF')).toHaveValue('777');
    expect(window.history.state?.dayWiseGuard).toBe(true);

    // The menu's ways out without a link ask too.
    const signOut = vi.fn();
    act(() => leaveThen(signOut));
    await screen.findByRole('alertdialog');
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(window.history.state?.dayWiseGuard).toBeFalsy();
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(values.saveMyDayValues).not.toHaveBeenCalled();

    // Discarding then lets another day load.
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    fireEvent.change(await screen.findByLabelText('PPF'), { target: { value: '888' } });
    fireEvent.change(select, { target: { value: select.options[1].value } });
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(select.value).toBe(select.options[1].value));
  });

  it('shows categories set by a refresh as not editable, and never sends them', async () => {
    const fake = await signIn('asha@example.com');
    showBalances();
    renderPage();
    const select = await daySelect();
    expect(select.value).toBe(PREVIEW_REFRESH_DATE);
    await waitForDay();
    const card = screen.getByRole('region', { name: /Asha/ });
    expect(within(card).getAllByText('From account balances')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    await screen.findByLabelText('PPF');
    expect(screen.queryByRole('textbox', { name: 'Bank balance' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Fixed deposits' })).toBeNull();
    expect(screen.getAllByRole('textbox')).toHaveLength(18);
    const bank = screen.getByRole('group', { name: 'Bank balance' });
    expect(bank).toHaveTextContent(formatInrExact(2_85_410_40 + 1_27_450_00));
    expect(bank).toHaveAccessibleDescription('This comes from your account balances on this day. You cannot change it here.');
    fireEvent.change(screen.getByLabelText('PPF'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/^Saved 1 change for 12 Dec 2026\.$/);
    // The step back that drops the history guard is not taken as the person's Back.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(window.history.state?.dayWiseGuard).toBeFalsy();
    expect(values.saveMyDayValues).toHaveBeenCalledWith(session.db, PREVIEW_IDS.asha, PREVIEW_REFRESH_DATE, { ppf: 100 }, expect.any(String));
    // And the data layer itself refuses a holdings category.
    const refused = await values.saveMyDayValues(session.db as Db, PREVIEW_IDS.asha, PREVIEW_REFRESH_DATE, { bank_balance: 1 }, '2026-12-13');
    expect(refused).toEqual({ ok: false, error: 'not_allowed' });
    expect(fake.snapshot().category_values.find((v) => v.member_id === PREVIEW_IDS.ashaMember && v.value_date === PREVIEW_REFRESH_DATE && v.category === 'bank_balance')?.value_paise).not.toBe(1);
  });

  it('masks every amount until balances are shown, and Edit asks to show them first', async () => {
    await signIn('asha@example.com');
    renderPage();
    await daySelect();
    await waitForDay();
    expect(document.body.textContent).not.toMatch(RUPEE_DIGITS);
    expect(screen.getAllByText('Hidden').length).toBeGreaterThan(5);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Edit shows your balances first.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit my values' }));
    // jsdom has no screen lock, so the check passes and the form opens with balances shown.
    await screen.findByLabelText('PPF');
    expect(document.body.textContent).toMatch(RUPEE_DIGITS);
  });

  it('shows a plain empty state when nobody has saved a day', async () => {
    await signIn('leela@example.com');
    renderPage();
    expect(await screen.findByRole('heading', { name: 'No days yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add my values' })).toHaveAttribute('href', '/values');
    expect(screen.queryByLabelText('Day')).toBeNull();
  });

  it('keeps the day list usable when one day fails to load', async () => {
    const fake = await signIn('asha@example.com');
    fake.configure({ failDates: ['2026-12-05'] });
    renderPage();
    const select = await daySelect();
    await waitForDay();
    fireEvent.change(select, { target: { value: '2026-12-05' } });
    expect(await screen.findByRole('heading', { name: 'We could not load 5 Dec 2026.' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: PREVIEW_REFRESH_DATE } });
    await screen.findByRole('region', { name: /Asha/ });
  });

  it('shows Try again when the day list cannot load', async () => {
    await signIn('asha@example.com');
    vi.mocked(dayValues.listValueDates).mockResolvedValueOnce({ ok: false, error: 'network' });
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not load the days with values. Try again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await daySelect();
  });

  it('opens the day in the address after a reload, paging back to find it', async () => {
    const fake = await signIn('asha@example.com');
    const days = sharmaDays(fake.snapshot());
    const old = days[days.length - 1];
    search = new URLSearchParams({ date: old });
    renderPage();
    const select = await daySelect();
    await waitFor(() => expect(select.value).toBe(old));
  });
});
