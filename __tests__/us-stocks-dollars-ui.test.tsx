/**
 * US stocks typed in dollars, on screen: the Update dialog, the account card with balances shown
 * and hidden, the rate update in Refresh balances, and the Home pill. The rate source is replaced
 * with a stand-in, so nothing reaches the network. Made-up values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { UsdInrResult } from '@/lib/fx/frankfurter';

const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));
const rate = vi.fn<(day: string) => Promise<UsdInrResult>>();
vi.mock('@/lib/fx/rate-source', () => ({ getUsdInrRate: (day: string) => rate(day) }));

import { BALANCE_VISIBILITY_STORAGE_KEY, BalanceVisibilityProvider } from '@/components/balance-visibility';
import { clearUsdRateCache } from '@/components/fx/usd-entry';
import { TypedValuesStep } from '@/components/refresh/typed-values-step';
import { TypedAccountsSection } from '@/components/settings/typed-accounts-section';
import { UsdRatePill } from '@/components/usd-rate-pill';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { localToday } from '@/lib/db/dates';
import type { Db } from '@/lib/db/types';
import { listMyTypedAccounts } from '@/lib/db/typed-accounts';
import { onValuesChanged } from '@/lib/values-changed';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';

blockNetwork();

let fake: FakeSupabase;
const ok = (rateMicros: number, rateDate: string): UsdInrResult => ({ kind: 'ok', rate: { rateMicros, rateDate, source: 'ecb' } });

async function signIn(oldRate = false) {
  fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history: true, typed: true, oldRate }));
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email: 'asha@example.com' };
}

function usStocks() {
  return (fake.snapshot().holding_values ?? []).filter((v) => v.holding_id.endsWith('300002')).sort((a, b) => a.value_date.localeCompare(b.value_date));
}

function show() {
  sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + 60_000 }));
}

beforeEach(async () => {
  clearUsdRateCache();
  rate.mockReset();
  sessionStorage.clear();
  await signIn();
});

afterEach(() => {
  sessionStorage.clear();
});

async function openUpdate() {
  render(
    <BalanceVisibilityProvider>
      <TypedAccountsSection />
    </BalanceVisibilityProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Update Vested, US stocks' }));
  return screen.findByRole('dialog');
}

describe('Settings, US stocks in dollars', () => {
  it('shows the saved dollars and rate, and hides the dollars with the balances', async () => {
    render(
      <BalanceVisibilityProvider>
        <TypedAccountsSection />
      </BalanceVisibilityProvider>,
    );
    const card = (await screen.findAllByTestId('typed-account')).find((c) => c.textContent?.includes('Vested')) as HTMLElement;
    expect(card.textContent).toContain('$ ••••••');
    expect(card.textContent).not.toContain('$1,562.50');
    expect(card.textContent).toContain('Rate ₹92.80 for $1, from 27 Nov 2026.');
  });

  it('shows the dollars once balances are shown', async () => {
    show();
    render(
      <BalanceVisibilityProvider>
        <TypedAccountsSection />
      </BalanceVisibilityProvider>,
    );
    const card = (await screen.findAllByTestId('typed-account')).find((c) => c.textContent?.includes('Vested')) as HTMLElement;
    expect(card.textContent).toContain('Last value $1,562.50 (₹1,45,000) on 28 Nov 2026.');
  });

  it('takes dollars, shows the ECB rate with its date and the rupees, and saves all three', async () => {
    show();
    rate.mockResolvedValue(ok(92_310_000, '2026-12-18'));
    const dialog = await openUpdate();
    const box = within(dialog).getByLabelText('Value in dollars');
    expect((box as HTMLInputElement).value).toBe('1562.50');
    fireEvent.change(box, { target: { value: '1,520' } });
    const line = await within(dialog).findByTestId('usd-rate');
    expect(line.textContent).toContain('ECB rate ₹92.31 for $1, from 18 Dec 2026.');
    expect(line.textContent).toContain('In rupees: ₹1,40,311.20');
    expect(rate).toHaveBeenCalledWith(localToday());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(usStocks().at(-1)).toMatchObject({ value_date: localToday(), value_paise: 1_40_311_20, usd_cents: 1_520_00, fx_rate_micros: 92_310_000, fx_rate_date: '2026-12-18' });
  });

  it('says why when the rate is from an earlier working day', async () => {
    rate.mockImplementation(async (day) => (day === '2026-12-13' ? ok(92_420_000, '2026-12-11') : ok(92_310_000, '2026-12-18')));
    const dialog = await openUpdate();
    fireEvent.change(within(dialog).getByLabelText('Value on'), { target: { value: '2026-12-13' } });
    await waitFor(() => expect(within(dialog).getByTestId('usd-rate').textContent).toContain('ECB rate ₹92.42 for $1, from 11 Dec 2026.'));
    expect(within(dialog).getByTestId('usd-rate').textContent).toContain('This is the last rate the ECB published on or before 13 Dec 2026.');
    expect(rate).toHaveBeenCalledWith('2026-12-13');
  });

  it('offline, it offers the last rate the app has with its date, and saves with it', async () => {
    rate.mockResolvedValue({ kind: 'failed', reason: 'network' });
    const dialog = await openUpdate();
    expect(await within(dialog).findByText('We could not get the ECB rate. You seem to be offline.')).toBeTruthy();
    const last = within(dialog).getByRole('radio', { name: 'Use the last rate the app has: ₹92.80 for $1, from 27 Nov 2026' }) as HTMLInputElement;
    expect(last.checked).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Value in dollars'), { target: { value: '1000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(usStocks().at(-1)).toMatchObject({ value_paise: 92_800_00, usd_cents: 1_000_00, fx_rate_micros: 92_800_000, fx_rate_date: '2026-11-27' });
  });

  it('offline, a typed rate counts for the value day, and a bad one is refused', async () => {
    rate.mockResolvedValue({ kind: 'failed', reason: 'http' });
    const dialog = await openUpdate();
    fireEvent.click(await within(dialog).findByRole('radio', { name: 'Type the rate' }));
    fireEvent.change(within(dialog).getByLabelText('Value in dollars'), { target: { value: '100' } });
    const rateBox = within(dialog).getByLabelText('Rupees for $1');
    fireEvent.change(rateBox, { target: { value: '0.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    expect(await within(dialog).findByText('Type the rate, such as 92.31.')).toBeTruthy();
    expect(document.activeElement).toBe(rateBox);
    fireEvent.change(rateBox, { target: { value: '91.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(usStocks().at(-1)).toMatchObject({ value_paise: 91_50_00, usd_cents: 100_00, fx_rate_micros: 91_500_000, fx_rate_date: localToday() });
  });

  it('starts the dollar box empty while balances are hidden', async () => {
    rate.mockResolvedValue(ok(92_310_000, '2026-12-18'));
    const dialog = await openUpdate();
    expect((within(dialog).getByLabelText('Value in dollars') as HTMLInputElement).value).toBe('');
  });

  it('puts the focus back on Try again when the second try fails too', async () => {
    rate.mockResolvedValue({ kind: 'failed', reason: 'network' });
    const dialog = await openUpdate();
    // A click focuses the button in a browser. jsdom does not, so the test does it.
    const again = await within(dialog).findByRole('button', { name: 'Try again' });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(rate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Try again' })));
  });

  it('Try again asks for the rate again', async () => {
    rate.mockResolvedValueOnce({ kind: 'failed', reason: 'network' }).mockResolvedValue(ok(92_310_000, '2026-12-18'));
    const dialog = await openUpdate();
    const again = await within(dialog).findByRole('button', { name: 'Try again' });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(within(dialog).getByTestId('usd-rate').textContent).toContain('ECB rate ₹92.31'));
    expect(rate).toHaveBeenCalledTimes(2);
    // The button that had the focus is gone, so the focus goes to the rate that replaced it.
    expect(document.activeElement).toBe(within(dialog).getByTestId('usd-rate'));
  });

  it('leaves the focus where the person put it while Try again was asking', async () => {
    let answer: (r: UsdInrResult) => void = () => {};
    rate.mockResolvedValueOnce({ kind: 'failed', reason: 'network' }).mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const dialog = await openUpdate();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Try again' }));
    const box = within(dialog).getByLabelText('Value in dollars');
    box.focus();
    await act(async () => answer({ kind: 'failed', reason: 'network' }));
    expect(document.activeElement).toBe(box);
  });

  it('ties a rate error in Settings to the rate box', async () => {
    rate.mockResolvedValue({ kind: 'failed', reason: 'network' });
    const dialog = await openUpdate();
    fireEvent.click(await within(dialog).findByRole('radio', { name: 'Type the rate' }));
    fireEvent.change(within(dialog).getByLabelText('Value in dollars'), { target: { value: '100' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    const error = await within(dialog).findByText('Type the rate, such as 92.31.');
    const rateBox = within(dialog).getByLabelText('Rupees for $1');
    const errorId = (error.id ? error : (error.closest('[id]') as HTMLElement)).id;
    expect(rateBox.getAttribute('aria-invalid')).toBe('true');
    expect(rateBox.getAttribute('aria-describedby')).toBe(errorId);
  });
});

describe('Refresh balances, the US stocks rate', () => {
  const TODAY = '2026-12-21';
  const renderStep = () =>
    render(
      <BalanceVisibilityProvider>
        <TypedValuesStep db={session.db as Db} userId={(session.user as { id: string }).id} today={TODAY} />
      </BalanceVisibilityProvider>,
    );

  it('updates the rate first, says so, then asks for the dollars', async () => {
    rate.mockResolvedValue(ok(92_430_000, '2026-12-18'));
    const changed = vi.fn();
    const off = onValuesChanged(changed);
    renderStep();
    expect((await screen.findByTestId('usd-rate-refresh')).textContent).toBe('Your US stocks now use the rate ₹92.43 for $1, from 18 Dec 2026.');
    expect(usStocks().at(-1)).toMatchObject({ value_date: TODAY, usd_cents: 1_562_50, fx_rate_micros: 92_430_000, value_paise: 1_44_421_88 });
    expect(changed).toHaveBeenCalled();
    off();
    // The dollars were last typed on 28 Nov, so the step still asks for them, in dollars.
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    const box = await screen.findByLabelText('Value today in dollars');
    expect(screen.getByText('You typed these dollars on 28 Nov 2026.')).toBeTruthy();
    fireEvent.change(box, { target: { value: '1600' } });
    expect((await screen.findByTestId('usd-rate')).textContent).toContain('In rupees: ');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(usStocks().at(-1)).toMatchObject({ value_date: TODAY, usd_cents: 1_600_00, value_paise: 1_47_888_00 }));
  });

  it('puts a rate error on the rate box, not the dollar box, and clears it when the rate changes', async () => {
    rate.mockResolvedValue({ kind: 'failed', reason: 'network' });
    renderStep();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    const box = await screen.findByLabelText('Value today in dollars');
    fireEvent.click(await screen.findByRole('radio', { name: 'Type the rate' }));
    fireEvent.change(box, { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const error = await screen.findByText('Type the rate, such as 92.31.');
    const rateBox = screen.getByLabelText('Rupees for $1');
    expect(document.activeElement).toBe(rateBox);
    expect(rateBox.getAttribute('aria-invalid')).toBe('true');
    expect(rateBox.getAttribute('aria-describedby')).toBe(error.id);
    expect(box.getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(rateBox, { target: { value: '92' } });
    expect(screen.queryByText('Type the rate, such as 92.31.')).toBeNull();
  });

  it('says the rate could not be updated and keeps every value', async () => {
    rate.mockResolvedValue({ kind: 'failed', reason: 'network' });
    const before = JSON.stringify(usStocks());
    renderStep();
    expect((await screen.findByTestId('usd-rate-refresh')).textContent).toBe('We could not get the dollar rate. Your US stocks keep their last rate.');
    expect(JSON.stringify(usStocks())).toBe(before);
  });
});

describe('Home, an old US stocks rate', () => {
  const TODAY = '2026-12-21';
  const renderPill = () =>
    render(
      <BalanceVisibilityProvider>
        <UsdRatePill today={TODAY} />
      </BalanceVisibilityProvider>,
    );

  it('updates an old rate in the background and shows nothing', async () => {
    await signIn(true);
    rate.mockResolvedValue(ok(92_430_000, '2026-12-18'));
    renderPill();
    await waitFor(() => expect(usStocks().at(-1)).toMatchObject({ value_date: TODAY, fx_rate_date: '2026-12-18' }));
    expect(screen.queryByTestId('usd-rate-pill')).toBeNull();
  });

  it('shows the pill when that fails, and the pill updates the rate on a tap', async () => {
    await signIn(true);
    rate.mockResolvedValueOnce({ kind: 'failed', reason: 'network' });
    renderPill();
    const pill = await screen.findByTestId('usd-rate-pill');
    expect(pill.textContent).toContain('US stocks use the dollar rate from 14 Aug 2026.');
    rate.mockResolvedValueOnce({ kind: 'failed', reason: 'network' });
    fireEvent.click(within(pill).getByRole('button', { name: 'Update rate' }));
    expect(await within(pill).findByText('We could not get the rate. Try again later.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(pill).getByRole('button', { name: 'Update rate' })));
    rate.mockResolvedValue(ok(92_430_000, '2026-12-18'));
    await act(async () => fireEvent.click(within(pill).getByRole('button', { name: 'Update rate' })));
    await waitFor(() => expect(screen.queryByTestId('usd-rate-pill')).toBeNull());
    expect(usStocks().at(-1)).toMatchObject({ value_date: TODAY, fx_rate_micros: 92_430_000 });
    // The pill gives way to a message that says so, and the focus goes to it.
    const done = screen.getByTestId('usd-rate-updated');
    expect(done.textContent).toBe('Your US stocks now use the rate ₹92.43 for $1, from 18 Dec 2026.');
    expect(document.activeElement).toBe(done);
  });

  it('shows nothing and asks nothing while the rate is recent', async () => {
    renderPill();
    await act(async () => {
      await listMyTypedAccounts(session.db as Db, (session.user as { id: string }).id);
    });
    expect(screen.queryByTestId('usd-rate-pill')).toBeNull();
    expect(rate).not.toHaveBeenCalled();
  });
});
