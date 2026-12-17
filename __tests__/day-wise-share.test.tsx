/**
 * Option A of share links on Day-wise: Share this day beside the day and in the 3-dot menu, and
 * what a shared link opens. Data calls run against the fake Supabase with the made-up families.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Share2 } from 'lucide-react';

const replace = vi.fn();
const router = { push: vi.fn(), replace };
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/day-wise',
  useSearchParams: () => search,
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));

const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }), toast }));

import { BalanceVisibilityProvider } from '@/components/balance-visibility';
import { HeaderMenu } from '@/components/header-menu';
import DayWisePage from '@/app/day-wise/page';
import { dayShort } from '@/lib/day-wise';
import { FakeSupabase, memoryStorage, type FakeState } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';

async function signIn(email: string) {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history: true }));
  const { data, error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  expect(error).toBeNull();
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email };
  return fake;
}

function sharmaDays(state: FakeState): string[] {
  const sharma = new Set(state.family_members.filter((m) => m.family_id === PREVIEW_IDS.sharma).map((m) => m.id));
  const days = new Set<string>();
  for (const v of state.category_values) if (sharma.has(v.member_id)) days.add(v.value_date);
  for (const v of state.holding_values ?? []) if (sharma.has(v.member_id)) days.add(v.value_date);
  return [...days].sort().reverse();
}

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function renderPage() {
  return render(
    <BalanceVisibilityProvider>
      <DayWisePage />
    </BalanceVisibilityProvider>,
  );
}

async function shownDay() {
  const select = (await screen.findByLabelText('Day')) as HTMLSelectElement;
  await waitFor(() => expect(select.value).not.toBe(''));
  return select.value;
}

const nav = navigator as unknown as { share?: unknown; canShare?: unknown };
const realClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  search = new URLSearchParams();
  session.db = null;
  session.user = null;
  delete nav.share;
  delete nav.canShare;
});

afterEach(() => {
  vi.clearAllMocks();
  delete nav.share;
  if (realClipboard) Object.defineProperty(navigator, 'clipboard', realClipboard);
});

describe('Share this day', () => {
  it('opens the browser share sheet with the day link and words that hold no amount or name', async () => {
    await signIn('asha@example.com');
    const share = vi.fn(async () => {});
    nav.share = share;
    renderPage();
    const day = await shownDay();
    fireEvent.click(screen.getByRole('button', { name: 'Share this day' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const sent = (share.mock.calls[0] as unknown[])[0] as { title: string; text: string; url: string };
    expect(sent).toEqual({
      title: 'Share this day',
      text: `Our values for ${dayShort(day)} in Finance Tracker. Sign in to see them.`,
      url: `${window.location.origin}/day-wise?date=${day}`,
    });
    expect(sent.text).not.toMatch(/₹|\d{5,}|Asha|Ravi|Meera/);
    expect(toast).not.toHaveBeenCalled();
  });

  it('copies the link and says so when the browser has no share sheet', async () => {
    await signIn('asha@example.com');
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    renderPage();
    const day = await shownDay();
    fireEvent.click(screen.getByRole('button', { name: 'Share this day' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/day-wise?date=${day}`));
    expect(toast).toHaveBeenCalledWith({ title: 'Link copied. Paste it to share this day.' });
  });

  it('says nothing when the person closes the share sheet', async () => {
    await signIn('asha@example.com');
    nav.share = vi.fn(async () => {
      throw new DOMException('closed', 'AbortError');
    });
    renderPage();
    await shownDay();
    fireEvent.click(screen.getByRole('button', { name: 'Share this day' }));
    await waitFor(() => expect(nav.share).toHaveBeenCalled());
    expect(toast).not.toHaveBeenCalled();
  });

  it('is in the 3-dot menu after Day-wise data when a page adds it', async () => {
    const onSelect = vi.fn();
    render(<HeaderMenu actions={[{ label: 'Share this day', icon: Share2, onSelect }]} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((n) => n.textContent);
    expect(items).toEqual(['Refresh balances', 'Day-wise data', 'Share this day', 'Settings', 'Log out']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Share this day' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('opening a shared day link', () => {
  it('opens the day it names with no note', async () => {
    const fake = await signIn('asha@example.com');
    const days = sharmaDays(fake.snapshot());
    search = new URLSearchParams({ date: days[2] });
    renderPage();
    await waitFor(async () => expect(await shownDay()).toBe(days[2]));
    expect(screen.queryByText(/Showing the/)).toBeNull();
  });

  it('opens the nearest day with a note when the day has no values', async () => {
    const fake = await signIn('asha@example.com');
    const days = sharmaDays(fake.snapshot());
    const asked = nextDay(days[1]);
    expect(days).not.toContain(asked);
    search = new URLSearchParams({ date: asked });
    renderPage();
    expect(await screen.findByText(`No values on ${dayShort(asked)}. Showing the nearest day, ${dayShort(days[1])}.`)).toBeInTheDocument();
    expect(await shownDay()).toBe(days[1]);
    expect(replace).toHaveBeenCalledWith(`/day-wise?date=${days[1]}`, { scroll: false });
  });

  it('opens the latest day with a note for a future date', async () => {
    const fake = await signIn('asha@example.com');
    const days = sharmaDays(fake.snapshot());
    search = new URLSearchParams({ date: '2099-01-01' });
    renderPage();
    expect(await screen.findByText(`1 Jan 2099 has not come yet. Showing the latest day, ${dayShort(days[0])}.`)).toBeInTheDocument();
    expect(await shownDay()).toBe(days[0]);
  });

  it.each(['2026-02-30', 'hello', 'unreadable', '2026-12-12T00:00'])('sends a date it cannot read (%s) to Home with a note', async (raw) => {
    await signIn('asha@example.com');
    search = new URLSearchParams({ date: raw });
    renderPage();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/?link=bad-date'));
  });
});
