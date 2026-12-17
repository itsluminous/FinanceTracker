/**
 * Settings > Accounts, the accounts the person types in. Runs against the dev
 * preview's fake database. Made-up values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));

import { BalanceVisibilityProvider } from '@/components/balance-visibility';
import { TypedAccountsSection } from '@/components/settings/typed-accounts-section';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { localToday } from '@/lib/db/dates';
import type { Db } from '@/lib/db/types';
import { saveMyTypedValues } from '@/lib/db/typed-accounts';
import { notifyValuesChanged } from '@/lib/values-changed';

let fake: FakeSupabase;

async function signIn(email = 'asha@example.com') {
  fake = new FakeSupabase(memoryStorage(), () => previewSeed());
  const { data } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email };
}

function renderSection() {
  return render(
    <BalanceVisibilityProvider>
      <TypedAccountsSection />
    </BalanceVisibilityProvider>,
  );
}

async function addBaroda(value = '45,000') {
  fireEvent.click(await screen.findByRole('button', { name: 'Add an account to type in' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Bank of Baroda' }));
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Fixed deposits' }));
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'FD 1' } });
  fireEvent.change(within(dialog).getByLabelText('Balance in rupees'), { target: { value } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add account' }));
  return dialog;
}

beforeEach(async () => {
  await signIn();
});
afterEach(() => {
  session.db = null;
  session.user = null;
});

describe('TypedAccountsSection', () => {
  it('says there are none yet, and offers only providers the app cannot read', async () => {
    renderSection();
    expect(await screen.findByText(/No accounts to type in yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add an account to type in' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: 'Bank of Baroda' })).toBeTruthy();
    expect(within(dialog).queryByRole('radio', { name: /HDFC/ })).toBeNull();
    expect(within(dialog).queryByRole('radio', { name: /PNB|Punjab/ })).toBeNull();
  });

  it('adds an account, shows it under its kind of value, and keeps the balance hidden', async () => {
    renderSection();
    await addBaroda();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const card = await screen.findByTestId('typed-account');
    expect(within(card).getByText('Bank of Baroda')).toBeTruthy();
    expect(within(card).getByText('FD 1')).toBeTruthy();
    expect(card.textContent).toContain('You type this one.');
    expect(card.textContent).not.toContain('45,000');
    expect(screen.getByRole('heading', { name: 'Fixed deposits' })).toBeTruthy();
    const typed = fake.snapshot().holdings?.find((h) => h.kind === 'typed');
    expect(typed?.member_id).toBe(PREVIEW_IDS.ashaMember);
    expect(fake.snapshot().holding_values?.find((v) => v.holding_id === typed?.id)).toMatchObject({ value_paise: 45_000_00, value_date: localToday(), source: 'manual' });
  });

  it('shows what is wrong and saves nothing for a missing provider, name or amount', async () => {
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Add an account to type in' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add account' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Pick a provider.');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Bank of Baroda' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Bank balance' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add account' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Give the account a name.');
    const nameBox = within(dialog).getByLabelText('Name');
    expect(nameBox.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(nameBox);
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Savings' } });
    fireEvent.change(within(dialog).getByLabelText('Balance in rupees'), { target: { value: '12abc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add account' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe('Type an amount, such as 45,000.');
    const valueBox = within(dialog).getByLabelText('Balance in rupees');
    expect(valueBox.getAttribute('aria-invalid')).toBe('true');
    expect(valueBox.getAttribute('aria-describedby')).toBe(alert.id);
    expect(nameBox.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(valueBox);
    expect(fake.snapshot().holdings?.some((h) => h.kind === 'typed') ?? false).toBe(false);
  });

  it('says so when the save fails, and keeps the dialog open', async () => {
    fake.configure({ failRpc: ['save_holding_values'] });
    renderSection();
    const dialog = await addBaroda();
    expect((await within(dialog).findByRole('alert')).textContent).toBe('We could not save it. Try again.');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(fake.snapshot().holdings?.some((h) => h.kind === 'typed') ?? false).toBe(false);
  });

  it('updates a balance for a picked day', async () => {
    renderSection();
    await addBaroda();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Update Bank of Baroda, FD 1' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Balance in rupees') as HTMLInputElement).value).toBe('45000');
    fireEvent.change(within(dialog).getByLabelText('Balance in rupees'), { target: { value: '47,500' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const typed = fake.snapshot().holdings?.find((h) => h.kind === 'typed');
    expect(fake.snapshot().holding_values?.find((v) => v.holding_id === typed?.id)?.value_paise).toBe(47_500_00);
  });

  it('refuses a future day', async () => {
    renderSection();
    await addBaroda();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Update Bank of Baroda, FD 1' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Balance on'), { target: { value: '2999-01-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Pick a day that is not in the future.');
    expect(within(dialog).getByLabelText('Balance on').getAttribute('aria-invalid')).toBe('true');
  });

  it('removes an account after a warning that its past values go too', async () => {
    renderSection();
    await addBaroda();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Bank of Baroda, FD 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Past totals on Home change too.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    await waitFor(() => expect(screen.queryByTestId('typed-account')).toBeNull());
    expect(fake.snapshot().holdings?.some((h) => h.kind === 'typed') ?? false).toBe(false);
  });

  it('keeps an earlier bank total as its own account when the first bank account is added', async () => {
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Add an account to type in' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Bank of Baroda' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Bank balance' }));
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Savings' } });
    fireEvent.change(within(dialog).getByLabelText('Balance in rupees'), { target: { value: '100' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add account' }));
    await waitFor(() => expect(screen.getAllByTestId('typed-account')).toHaveLength(2));
    expect(screen.getByText('Earlier total')).toBeTruthy();
    expect(screen.getByText(/Your total from before you added accounts here/)).toBeTruthy();
  });

  it('reads the list again when a balance is typed somewhere else, such as Refresh balances', async () => {
    fake = new FakeSupabase(memoryStorage(), () => previewSeed({ history: true, typed: true }));
    const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
    session.db = fake as unknown as Db;
    session.user = { id: (data as { user: { id: string } }).user.id, email: 'asha@example.com' };
    renderSection();
    await screen.findByText(/\b5 Dec 2026/);
    const ppf = fake.snapshot().holdings?.find((h) => h.kind === 'typed' && h.label === 'PPF');
    const today = localToday();
    const saved = await saveMyTypedValues(session.db as Db, session.user.id, today, [{ holdingId: ppf!.id, valuePaise: 4_12_000_00 }], today);
    expect(saved.ok).toBe(true);
    notifyValuesChanged();
    await waitFor(() => expect(screen.queryByText(/\b5 Dec 2026/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Update State Bank of India, PPF' })).toBeTruthy();
  });

  it('offers a retry when the list cannot load', async () => {
    fake.reset({ ...fake.snapshot(), offline: true });
    renderSection();
    expect((await screen.findByRole('alert')).textContent).toBe('We could not load the accounts you type in.');
    fake.reset({ ...fake.snapshot(), offline: false });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No accounts to type in yet/)).toBeTruthy();
  });
});
