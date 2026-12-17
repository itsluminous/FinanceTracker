/**
 * The typing part of Refresh balances, against the dev preview's fake
 * database, and where the Refresh dialog shows it. Made-up values only.
 */
import { vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BalanceVisibilityProvider } from '@/components/balance-visibility';
import { useRefreshController } from '@/hooks/use-refresh-controller';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { addMyTypedAccount, listMyTypedAccounts } from '@/lib/db/typed-accounts';
import type { Db } from '@/lib/db/types';
import { testDeps, type TestDeps } from '@/lib/refresh-ui/testing/test-deps';
import { onValuesChanged } from '@/lib/values-changed';
import { t } from '@/lib/i18n';
import { RefreshDialog } from '@/components/refresh/refresh-dialog';
import { TypedValuesStep } from '@/components/refresh/typed-values-step';

const TODAY = '2026-12-20';

async function setUp(accounts: { provider: string; name: string; date: string }[]) {
  const fake = new FakeSupabase(memoryStorage(), () => previewSeed());
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  const db = fake as unknown as Db;
  const userId = (data as { user: { id: string } }).user.id;
  for (const a of accounts) {
    const r = await addMyTypedAccount(db, userId, { provider: a.provider, category: 'fixed_deposits', name: a.name, valuePaise: 1_000_00, date: a.date }, 'Earlier total', TODAY);
    if (!r.ok) throw new Error('seed failed');
  }
  return { fake, db, userId };
}

function renderStep(db: Db, userId: string) {
  return render(
    <BalanceVisibilityProvider>
      <TypedValuesStep db={db} userId={userId} today={TODAY} />
    </BalanceVisibilityProvider>,
  );
}

describe('TypedValuesStep', () => {
  it('asks for each account a week old or more, one at a time, and saves each one at once', async () => {
    const { db, userId } = await setUp([
      { provider: 'bank_of_baroda', name: 'FD old', date: '2026-12-01' },
      { provider: 'axis', name: 'FD fresh', date: '2026-12-19' },
      { provider: 'bank_of_baroda', name: 'FD week', date: '2026-12-13' },
    ]);
    const changed = vi.fn();
    const stop = onValuesChanged(changed);
    renderStep(db, userId);
    expect(await screen.findByText('1 of 2')).toBeTruthy();
    expect(screen.getByText('Bank of Baroda, FD old')).toBeTruthy();
    expect(screen.queryByText(/FD fresh/)).toBeNull();
    expect(screen.getByText('Skip keeps the last value.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('2 of 2')).toBeTruthy();
    expect(screen.getByText('Bank of Baroda, FD week')).toBeTruthy();
    const box = screen.getByLabelText('Balance today in rupees');
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.change(box, { target: { value: '2,500' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    });
    expect(await screen.findByText('Saved 1 balance you typed.')).toBeTruthy();
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    const list = await listMyTypedAccounts(db, userId);
    if (!list.ok) throw new Error('list failed');
    expect(list.value.find((a) => a.name === 'FD week')).toMatchObject({ lastPaise: 2_500_00, lastDate: TODAY });
    expect(list.value.find((a) => a.name === 'FD old')).toMatchObject({ lastPaise: 1_000_00, lastDate: '2026-12-01' });
  });

  it('says what is wrong with an amount, marks the box, and saves nothing', async () => {
    const { fake, db, userId } = await setUp([{ provider: 'bank_of_baroda', name: 'FD old', date: '2026-12-01' }]);
    renderStep(db, userId);
    const box = await screen.findByLabelText('Balance today in rupees');
    fireEvent.change(box, { target: { value: '12abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Type an amount, such as 45,000.');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toContain('-error');
    expect(fake.snapshot().holding_values?.some((v) => v.value_date === TODAY)).toBe(false);
  });

  it('stays on the account when the save fails, so it can be tried again or skipped', async () => {
    const { fake, db, userId } = await setUp([{ provider: 'bank_of_baroda', name: 'FD old', date: '2026-12-01' }]);
    fake.configure({ failRpc: ['save_holding_values'] });
    renderStep(db, userId);
    fireEvent.change(await screen.findByLabelText('Balance today in rupees'), { target: { value: '10' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    });
    expect((await screen.findByRole('alert')).textContent).toBe('We could not save this balance. Try again, or skip it.');
    expect(screen.getByText('1 of 1')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Balance today in rupees'));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Nothing new was typed. The last values stay.')).toBeTruthy();
  });

  it('says the accounts are up to date when none is a week old', async () => {
    const { db, userId } = await setUp([{ provider: 'bank_of_baroda', name: 'FD', date: '2026-12-19' }]);
    renderStep(db, userId);
    expect(await screen.findByText('The accounts you type in are up to date.')).toBeTruthy();
  });

  it('shows nothing for a person with no typed accounts', async () => {
    const { db, userId } = await setUp([]);
    const { container } = renderStep(db, userId);
    await waitFor(() => expect(container.querySelector('[data-testid="typed-step"]')).toBeNull());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.textContent).toBe('');
  });

  it('offers a retry when the accounts cannot load', async () => {
    const { fake, db, userId } = await setUp([{ provider: 'bank_of_baroda', name: 'FD old', date: '2026-12-01' }]);
    const state = fake.snapshot();
    fake.reset({ ...state, offline: true });
    renderStep(db, userId);
    expect((await screen.findByRole('alert')).textContent).toBe('We could not load the accounts you type in.');
    fake.reset({ ...state, offline: false });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1 of 1')).toBeTruthy();
  });
});

function Harness({ deps }: { deps: TestDeps }) {
  const controller = useRefreshController(deps);
  return (
    <RefreshDialog
      open
      onOpenChange={() => undefined}
      controller={controller}
      platform={deps.platform}
      clock={deps.clock}
      onAddByHand={() => undefined}
      afterRun={<p data-testid="after-run">typing part</p>}
    />
  );
}

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('Refresh dialog and the typing part', () => {
  beforeAll(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('shows it in the browser, under the note that reading runs in the Android app', async () => {
    render(<Harness deps={testDeps({ web: true })} />);
    await settle();
    await settle();
    expect(screen.getByTestId('web-panel')).toBeTruthy();
    expect(screen.getByTestId('after-run')).toBeTruthy();
  });

  it('shows it when there are no logins to read', async () => {
    render(<Harness deps={testDeps({ logins: [] })} />);
    await settle();
    await settle();
    expect(screen.getByText(t('refresh.noLogins'))).toBeTruthy();
    expect(screen.getByTestId('after-run')).toBeTruthy();
  });

  it('does not show it while a run is still going', async () => {
    render(<Harness deps={testDeps({})} />);
    await settle();
    await settle();
    expect(screen.queryByTestId('summary')).toBeNull();
    expect(screen.queryByTestId('after-run')).toBeNull();
  });
});
