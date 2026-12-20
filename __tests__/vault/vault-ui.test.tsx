/**
 * The vault provider and Settings > Vault and Accounts against the fake
 * Supabase with made-up families: create, unlock, wrong passphrase, auto-lock
 * on the wall clock, change passphrase, and add, edit and delete a login.
 * Every secret typed here is a poison string: the console, the fake's stored
 * rows (other than as ciphertext) and the page must never carry it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/settings/accounts', useSearchParams: () => new URLSearchParams() }));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));
const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));
import { SettingsShell } from '@/components/settings/settings-shell';
import { AccountsSettings } from '@/components/settings/accounts-settings';
import { VaultSettings } from '@/components/settings/vault-settings';
import { AppLockProvider } from '@/components/app-lock/app-lock-provider';
import { APP_LOCK_STORAGE_KEY } from '@/lib/app-lock/settings';
import { AUTO_LOCK_LONG_MS, AUTO_LOCK_SHORT_MS, VaultProvider, useVault } from '@/components/vault/vault-provider';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { createVault, fromSecretRow, fromVaultKeysRow, toVaultKeysRow, unlockVault } from '@/lib/vault';
import { pickableCategories, providersIn } from '@/lib/providers/registry';
import { SETTINGS_BACK_HOOK } from '@/lib/native/settings-back';

const POISON = {
  passphrase: 'POISON-passphrase-7Q2!',
  next: 'POISON-next-passphrase-9Z!',
  user: 'POISON-user-4471',
  password: 'POISON-pass-8812',
  newPassword: 'POISON-newpass-3390',
};
const ALL_POISON = Object.values(POISON).concat(PREVIEW_PASSWORD);

let fake: FakeSupabase;
let logs: string[];

/** The real check against the fake's accounts, as SecureProviders passes it. */
const verify = (password: string) => Promise.resolve(fake.checkPassword(session.user!.email, password));

async function signIn(email = 'asha@example.com') {
  fake = new FakeSupabase(memoryStorage(), previewSeed);
  const { data } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email };
}

beforeEach(async () => {
  // Radix's checkbox measures itself. jsdom has no ResizeObserver.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  logs = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
  localStorage.clear();
  sessionStorage.clear();
  await signIn();
});

/** Every place a typed secret could leak to: the console, the app's own storage, the fake's rows in plain or hex. */
function findLeaks(): string[] {
  const found: string[] = [];
  for (const line of logs) for (const p of ALL_POISON) if (line.includes(p)) found.push(`console: ${p}`);
  const stores = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
  for (const p of ALL_POISON) if (stores.includes(p)) found.push(`storage: ${p}`);
  const state = JSON.stringify(fake.snapshot());
  for (const p of Object.values(POISON)) {
    if (state.includes(p) || state.includes(Buffer.from(p).toString('hex'))) found.push(`rows: ${p}`);
  }
  return found;
}

afterEach(() => {
  expect(findLeaks()).toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the leak check', () => {
  it('catches a secret written to the console or to storage', () => {
    console.error('login failed for', POISON.password);
    sessionStorage.setItem('draft', POISON.user);
    expect(findLeaks()).toEqual([`console: ${POISON.password}`, `storage: ${POISON.user}`]);
    logs = [];
    sessionStorage.clear();
  });
});

function Shell({ page }: { page: 'vault' | 'accounts' }) {
  return (
    <VaultProvider db={session.db as Db} userId={session.user?.id ?? null} verifyPassword={verify}>
      <SettingsShell selected={page}>{page === 'vault' ? <VaultSettings /> : <AccountsSettings />}</SettingsShell>
    </VaultProvider>
  );
}

const type = (label: string | RegExp, value: string, root: HTMLElement = document.body) =>
  fireEvent.change(within(root).getByLabelText(label), { target: { value } });

async function createVaultInUi() {
  render(<Shell page="vault" />);
  await screen.findByRole('form', { name: 'Set up the vault' });
  type('New passphrase', POISON.passphrase);
  type('Type it again', POISON.passphrase);
  type('Your sign-in password', PREVIEW_PASSWORD);
  fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
  await screen.findByRole('button', { name: 'Lock now' }, { timeout: 10_000 });
}

describe('Settings > Vault', () => {
  it('refuses a passphrase that is the sign-in password, then creates the vault', async () => {
    render(<Shell page="vault" />);
    await screen.findByRole('form', { name: 'Set up the vault' });
    type('New passphrase', PREVIEW_PASSWORD + '-long-enough');
    type('Type it again', PREVIEW_PASSWORD + '-long-enough');
    type('Your sign-in password', PREVIEW_PASSWORD + '-long-enough');
    fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await screen.findByText('Use a passphrase that is not your sign-in password.');
    expect(fake.snapshot().vault_keys ?? []).toHaveLength(0);
    type('New passphrase', 'short');
    type('Type it again', 'short');
    type('Your sign-in password', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await screen.findByText('Use at least 14 characters.');
  });

  it('refuses setup when the typed sign-in password is not the real one', async () => {
    render(<Shell page="vault" />);
    await screen.findByRole('form', { name: 'Set up the vault' });
    type('New passphrase', POISON.passphrase);
    type('Type it again', POISON.passphrase);
    type('Your sign-in password', 'POISON-not-my-password');
    fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await screen.findByText('That sign-in password is not right. Type the password you sign in with.');
    expect(fake.snapshot().vault_keys ?? []).toHaveLength(0);
  });

  it('a sign-in password check that cannot answer reads as a failed save, not a wrong password', async () => {
    render(
      <VaultProvider db={session.db as Db} userId={session.user!.id} verifyPassword={() => Promise.reject(new Error('offline'))}>
        <SettingsShell selected="vault">
          <VaultSettings />
        </SettingsShell>
      </VaultProvider>,
    );
    await screen.findByRole('form', { name: 'Set up the vault' });
    type('New passphrase', POISON.passphrase);
    type('Type it again', POISON.passphrase);
    type('Your sign-in password', PREVIEW_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await screen.findByText('We could not save it. Check your connection and try again.');
    expect(fake.snapshot().vault_keys ?? []).toHaveLength(0);
  });

  it('says so when another device made a vault during setup, after the form is gone', async () => {
    render(<Shell page="vault" />);
    await screen.findByRole('form', { name: 'Set up the vault' });
    // Another device creates a vault between this page loading and the save.
    const other = await createVault(session.user!.id, 'made-up-other-device-passphrase');
    other.vault.lock();
    await (session.db as Db).from('vault_keys').insert(toVaultKeysRow(other.record) as never);
    type('New passphrase', POISON.passphrase);
    type('Type it again', POISON.passphrase);
    type('Your sign-in password', PREVIEW_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    expect(await screen.findByRole('alert', {}, { timeout: 10_000 })).toHaveTextContent('The vault changed on another device. Look at it again and retry.');
    await screen.findByRole('form', { name: 'Unlock the vault' });
    expect(fake.snapshot().vault_keys ?? []).toHaveLength(1);
  }, 30_000);

  const CONFLICT = 'The vault changed on another device. Look at it again and retry.';
  const vaultUi = (userId: string | null) => (
    <VaultProvider db={session.db as Db} userId={userId} verifyPassword={verify}>
      <SettingsShell selected="vault">
        <VaultSettings />
      </SettingsShell>
    </VaultProvider>
  );
  /** Setup loses to a vault another device made meanwhile, so the page shows the conflict notice. */
  async function causeConflict() {
    const view = render(vaultUi(session.user!.id));
    await screen.findByRole('form', { name: 'Set up the vault' });
    const other = await createVault(session.user!.id, 'made-up-other-device-passphrase');
    other.vault.lock();
    await (session.db as Db).from('vault_keys').insert(toVaultKeysRow(other.record) as never);
    type('New passphrase', POISON.passphrase);
    type('Type it again', POISON.passphrase);
    type('Your sign-in password', PREVIEW_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await screen.findByText(CONFLICT, {}, { timeout: 10_000 });
    await screen.findByRole('form', { name: 'Unlock the vault' });
    return view;
  }

  it('drops that notice when the next action starts', async () => {
    await causeConflict();
    type('Passphrase', 'POISON-wrong-but-long-2');
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByText('That passphrase is not right. Try again.', {}, { timeout: 10_000 });
    expect(screen.queryByText(CONFLICT)).toBeNull();
  }, 30_000);

  it('drops that notice on Try again, and when the same account signs in again', async () => {
    const view = await causeConflict();
    view.rerender(vaultUi(null));
    view.rerender(vaultUi(session.user!.id));
    await screen.findByRole('form', { name: 'Unlock the vault' });
    expect(screen.queryByText(CONFLICT)).toBeNull();
    // Try again (reload) starts fresh too.
    function NoticeProbe() {
      const v = useVault();
      return (
        <div>
          <p data-testid="notice">{v.notice ?? 'none'}</p>
          <button onClick={() => void v.reload()}>try again</button>
          <button onClick={() => void v.setup(POISON.passphrase, POISON.passphrase, PREVIEW_PASSWORD, false).catch(() => undefined)}>setup</button>
        </div>
      );
    }
    view.rerender(
      <VaultProvider db={session.db as Db} userId={session.user!.id} verifyPassword={verify}>
        <NoticeProbe />
      </VaultProvider>,
    );
    await (session.db as Db).from('vault_keys').delete().eq('user_id', session.user!.id);
    fireEvent.click(screen.getByRole('button', { name: 'try again' }));
    await act(async () => {});
    const again = await createVault(session.user!.id, 'made-up-other-device-passphrase');
    again.vault.lock();
    // The page still thinks there is no vault: setup loses again and raises the notice.
    await (session.db as Db).from('vault_keys').insert(toVaultKeysRow(again.record) as never);
    fireEvent.click(screen.getByRole('button', { name: 'setup' }));
    await waitFor(() => expect(screen.getByTestId('notice')).toHaveTextContent(/^conflict$/), { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: 'try again' }));
    await waitFor(() => expect(screen.getByTestId('notice')).toHaveTextContent(/^none$/));
  }, 30_000);

  it('never shows that notice after sign-out or to another account', async () => {
    const view = await causeConflict();
    view.rerender(vaultUi(null));
    expect(screen.queryByText(CONFLICT)).toBeNull();
    const { data } = await fake.auth.signInWithPassword({ email: 'ravi@example.com', password: PREVIEW_PASSWORD });
    view.rerender(vaultUi((data as { user: { id: string } }).user.id));
    await screen.findByRole('form', { name: 'Set up the vault' });
    expect(screen.queryByText(CONFLICT)).toBeNull();
  }, 30_000);

  it('creates, locks, refuses a wrong passphrase, unlocks and changes it', async () => {
    await createVaultInUi();
    const rows = fake.snapshot().vault_keys ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(session.user?.id);
    fireEvent.click(screen.getByRole('button', { name: 'Lock now' }));
    await screen.findByRole('form', { name: 'Unlock the vault' });
    type('Passphrase', 'POISON-wrong-but-long-1');
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByText('That passphrase is not right. Try again.', {}, { timeout: 10_000 });
    type('Passphrase', POISON.passphrase);
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('button', { name: 'Lock now' }, { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: 'Change passphrase' }));
    type('Current passphrase', POISON.passphrase);
    type('New passphrase', POISON.next);
    type('Type it again', POISON.next);
    type('Your sign-in password', PREVIEW_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Save new passphrase' }));
    await screen.findByText('Passphrase changed. Your saved logins still work.', {}, { timeout: 20_000 });
    const record = fromVaultKeysRow((fake.snapshot().vault_keys ?? [])[0] as never);
    await expect(unlockVault(session.user!.id, record, POISON.next)).resolves.toBeDefined();
    await expect(unlockVault(session.user!.id, record, POISON.passphrase)).rejects.toThrow();
  }, 60_000);

  it('keeps the change boxes hidden until Change passphrase, and moves focus in and back out', async () => {
    await createVaultInUi();
    // The bug: after unlock the page showed every change box at once.
    expect(screen.queryByLabelText('Current passphrase')).toBeNull();
    expect(screen.queryByRole('form', { name: 'Change the passphrase' })).toBeNull();
    const open = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Change passphrase' }));
      return screen.getByRole('form', { name: 'Change the passphrase' });
    };

    // Cancel closes the form, clears it, and puts focus back on the button.
    let form = open();
    expect(document.activeElement).toBe(within(form).getByLabelText('Current passphrase'));
    expect(screen.queryByRole('button', { name: 'Change passphrase' })).toBeNull();
    type('Current passphrase', POISON.passphrase, form);
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Change the passphrase' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change passphrase' }));
    form = open();
    expect(within(form).getByLabelText('Current passphrase')).toHaveValue('');

    // Escape closes it the same way.
    fireEvent.keyDown(within(form).getByLabelText('New passphrase'), { key: 'Escape' });
    expect(screen.queryByRole('form', { name: 'Change the passphrase' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change passphrase' }));

    // A wrong current passphrase: the message sits under that box, the box is marked, and focus goes there.
    form = open();
    type('Current passphrase', 'POISON-wrong-but-long-1', form);
    type('New passphrase', POISON.next, form);
    type('Type it again', POISON.next, form);
    type('Your sign-in password', PREVIEW_PASSWORD, form);
    fireEvent.click(within(form).getByRole('button', { name: 'Save new passphrase' }));
    const alert = await within(form).findByRole('alert', {}, { timeout: 20_000 });
    expect(alert).toHaveTextContent('That passphrase is not right. Try again.');
    const current = within(form).getByLabelText('Current passphrase');
    expect(current).toHaveAttribute('aria-invalid', 'true');
    expect(current.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    expect(current).toHaveValue('');
    expect(document.activeElement).toBe(current);
    expect(within(form).getByLabelText('New passphrase')).toHaveValue(POISON.next);
    // Only the box that was wrong is cleared.
    expect(within(form).getByLabelText('Your sign-in password')).toHaveValue(PREVIEW_PASSWORD);

    // A save closes the form, says so, and puts focus back on the button.
    type('Current passphrase', POISON.passphrase, form);
    type('Your sign-in password', PREVIEW_PASSWORD, form);
    fireEvent.click(within(form).getByRole('button', { name: 'Save new passphrase' }));
    await screen.findByText('Passphrase changed. Your saved logins still work.', {}, { timeout: 20_000 });
    expect(screen.queryByRole('form', { name: 'Change the passphrase' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change passphrase' })));
    expect(screen.getByText('Passphrase changed. Your saved logins still work.')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Change passphrase' })).toHaveAccessibleDescription('Passphrase changed. Your saved logins still work.');

    // Locking drops the open form and the saved message. The next unlock starts closed.
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Lock now' }));
    await screen.findByRole('form', { name: 'Unlock the vault' });
    type('Passphrase', POISON.next);
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('button', { name: 'Lock now' }, { timeout: 10_000 });
    expect(screen.queryByRole('form', { name: 'Change the passphrase' })).toBeNull();
    expect(screen.queryByText('Passphrase changed. Your saved logins still work.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change passphrase' })).toBeInTheDocument();
  }, 90_000);

  it('shows each change failure under the box it is about, and moves focus there', async () => {
    await createVaultInUi();
    fireEvent.click(screen.getByRole('button', { name: 'Change passphrase' }));
    const form = screen.getByRole('form', { name: 'Change the passphrase' });
    type('Current passphrase', POISON.passphrase, form);
    type('New passphrase', POISON.next, form);
    type('Type it again', POISON.next + 'x', form);
    type('Your sign-in password', PREVIEW_PASSWORD, form);
    fireEvent.click(within(form).getByRole('button', { name: 'Save new passphrase' }));
    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('The two passphrases are not the same.');
    const again = within(form).getByLabelText('Type it again');
    expect(again).toHaveAttribute('aria-invalid', 'true');
    expect(again.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    await waitFor(() => expect(document.activeElement).toBe(again));
    expect(within(form).getByLabelText('Current passphrase')).not.toHaveAttribute('aria-invalid');
    // Only the box the failure is about needs fixing: the other boxes keep what was typed.
    expect(within(form).getByLabelText('Current passphrase')).toHaveValue(POISON.passphrase);
    expect(within(form).getByLabelText('Your sign-in password')).toHaveValue(PREVIEW_PASSWORD);
    // Typing in the box takes its mark away, and Save works again.
    type('Type it again', POISON.next, form);
    expect(again).not.toHaveAttribute('aria-invalid');
    expect(within(form).queryByRole('alert')).toBeNull();
    expect(within(form).getByRole('button', { name: 'Save new passphrase' })).toBeEnabled();
  }, 60_000);

  it('Android Back closes the open change form as Cancel does, and is left alone when it is closed', async () => {
    const back = () => (window as unknown as Record<string, (() => string) | undefined>)[SETTINGS_BACK_HOOK];
    await createVaultInUi();
    // Closed: no hook, so Back goes to the page before, as on every Settings page.
    expect(back()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Change passphrase' }));
    const form = screen.getByRole('form', { name: 'Change the passphrase' });
    type('Current passphrase', POISON.passphrase, form);
    let answer: string | undefined;
    act(() => {
      answer = back()?.();
    });
    expect(answer).toBe('closed');
    expect(screen.queryByRole('form', { name: 'Change the passphrase' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change passphrase' }));
    expect(back()).toBeUndefined();
    // Reopened, it starts empty.
    fireEvent.click(screen.getByRole('button', { name: 'Change passphrase' }));
    expect(screen.getByLabelText('Current passphrase')).toHaveValue('');
    // While a save runs Cancel is off, so Back does nothing: the form stays and the save finishes.
    fake.configure({ latencyMs: 300 });
    type('Current passphrase', POISON.passphrase);
    type('New passphrase', POISON.next);
    type('Type it again', POISON.next);
    type('Your sign-in password', PREVIEW_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Save new passphrase' }));
    await screen.findByRole('button', { name: 'Changing...' });
    act(() => {
      answer = back()?.();
    });
    expect(answer).toBe('closed');
    expect(screen.getByRole('form', { name: 'Change the passphrase' })).toBeInTheDocument();
    await screen.findByText('Passphrase changed. Your saved logins still work.', {}, { timeout: 20_000 });
  }, 60_000);

  it('a save that ends after the vault locked says nothing on the next unlock', async () => {
    await createVaultInUi();
    fireEvent.click(screen.getByRole('button', { name: 'Change passphrase' }));
    const form = screen.getByRole('form', { name: 'Change the passphrase' });
    type('Current passphrase', POISON.passphrase, form);
    type('New passphrase', POISON.next, form);
    type('Type it again', POISON.next, form);
    type('Your sign-in password', PREVIEW_PASSWORD, form);
    const before = JSON.stringify(fake.snapshot().vault_keys);
    fireEvent.click(within(form).getByRole('button', { name: 'Save new passphrase' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock now' }));
    await screen.findByRole('form', { name: 'Unlock the vault' });
    // The save still lands, as it did before this change.
    await waitFor(() => expect(JSON.stringify(fake.snapshot().vault_keys)).not.toBe(before), { timeout: 20_000 });
    type('Passphrase', POISON.next);
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('button', { name: 'Lock now' }, { timeout: 10_000 });
    expect(screen.queryByText('Passphrase changed. Your saved logins still work.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change passphrase' })).not.toHaveAttribute('aria-describedby');
  }, 60_000);
});

describe('vault auto-lock (wall clock)', () => {
  function Probe() {
    const v = useVault();
    return (
      <div>
        <p data-testid="status">{v.status}</p>
        <button onClick={() => void v.setup(POISON.passphrase, POISON.passphrase, PREVIEW_PASSWORD, false).catch(() => undefined)}>setup short</button>
        <p data-testid="keep">{String(v.keepUnlocked)}</p>
        <button onClick={() => void v.unlock(POISON.passphrase, true).catch(() => undefined)}>unlock long</button>
        <button
          onClick={() => {
            v.unlock(POISON.passphrase, false).catch((e: { code?: string }) => (document.title = e.code ?? 'error'));
            v.lock();
          }}
        >
          unlock then lock
        </button>
      </div>
    );
  }

  it('locks after 2 minutes idle, and at once on hide, without Keep unlocked; after 15 minutes with it', async () => {
    let clock = 5_000_000;
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    render(
      <VaultProvider db={session.db as Db} userId={session.user!.id} now={() => clock} verifyPassword={verify}>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^absent$/));
    fireEvent.click(screen.getByRole('button', { name: 'setup short' }));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/), { timeout: 10_000 });
    const show = () => act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // The timer is frozen in the background: only the clock moved.
    clock += AUTO_LOCK_SHORT_MS;
    await act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);

    fireEvent.click(screen.getByRole('button', { name: 'unlock long' }));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/), { timeout: 10_000 });
    await act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    clock += AUTO_LOCK_LONG_MS - 1000;
    await show();
    expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/);
    await act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    clock += 1000;
    await show();
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
  }, 60_000);

  it('locks on the first keypress after the idle limit passed with no timer firing', async () => {
    let clock = 5_000_000;
    render(
      <VaultProvider db={session.db as Db} userId={session.user!.id} now={() => clock} verifyPassword={verify}>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^absent$/));
    fireEvent.click(screen.getByRole('button', { name: 'setup short' }));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/), { timeout: 10_000 });
    clock += AUTO_LOCK_SHORT_MS;
    await act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
  }, 30_000);

  it('a lock during an unlock wins: the vault stays locked', async () => {
    render(
      <VaultProvider db={session.db as Db} userId={session.user!.id} verifyPassword={verify}>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^absent$/));
    fireEvent.click(screen.getByRole('button', { name: 'setup short' }));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/), { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: 'unlock then lock' }));
    await waitFor(() => expect(document.title).toBe('interrupted'), { timeout: 10_000 });
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
    document.title = '';
  }, 30_000);

  it('locks when the app lock closes over the app, and the app lock opening does not unlock it', async () => {
    const storage = new Map<string, string>([[APP_LOCK_STORAGE_KEY, JSON.stringify({ enabled: true, timeoutMs: 60_000, desktop: true })]]);
    const store = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) } as unknown as Storage;
    let clock = 9_000_000;
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    const auth = { isAvailable: async () => ({ available: true as const }), authenticate: vi.fn(async () => ({ ok: true as const })), setSecureWindow: async () => true };
    render(
      <AppLockProvider userId={session.user!.id} onSignOut={async () => {}} authenticator={auth} storage={store} native={false} now={() => clock}>
        <VaultProvider db={session.db as Db} userId={session.user!.id} now={() => clock} verifyPassword={verify}>
          <Probe />
        </VaultProvider>
      </AppLockProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^absent$/));
    fireEvent.click(screen.getByRole('button', { name: 'setup short' }));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/), { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: 'unlock long' }));
    await waitFor(() => expect(screen.getByTestId('keep')).toHaveTextContent(/^true$/), { timeout: 10_000 });
    // Keep unlocked survives a hide, but the app lock timing out on return locks the vault too.
    auth.authenticate.mockImplementation(async () => ({ ok: false, reason: 'CANCELLED' }) as never);
    await act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    clock += 60_000;
    await act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByTestId('app-lock-screen')).not.toBeNull();
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
    auth.authenticate.mockImplementation(async () => ({ ok: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(screen.queryByTestId('app-lock-screen')).toBeNull());
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
  }, 30_000);

  it('locks at once when hidden without Keep unlocked', async () => {
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    render(
      <VaultProvider db={session.db as Db} userId={session.user!.id} verifyPassword={verify}>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^absent$/));
    fireEvent.click(screen.getByRole('button', { name: 'setup short' }));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/), { timeout: 10_000 });
    await act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
  }, 30_000);
});

describe('Settings > Accounts', () => {
  it('picks a category from the registry, then a provider, encrypts before the write, edits and deletes', async () => {
    await createVaultInUi();
    const { unmount } = render(<Shell page="accounts" />);
    // Two VaultProviders now: work in the Accounts one, which is locked.
    unmount();
    document.body.innerHTML = '';
    render(<Shell page="accounts" />);
    await screen.findByText('No logins yet. Add one to let the Android app read your balances.');
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    // The registry drives the pickers, and hand-entered kinds (property, other) are not offered.
    const categories = within(dialog).getByRole('group', { name: 'Kind of account' });
    expect(within(categories).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual(pickableCategories().map((c) => c.id));
    expect(within(categories).queryByRole('radio', { name: 'Property' })).toBeNull();
    expect(within(categories).queryByRole('radio', { name: 'Other investments' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    const providers = within(dialog).getByRole('group', { name: 'Provider' });
    expect(within(providers).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual(providersIn('banks').map((p) => p.id));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Punjab National Bank' }));
    // Locked: unlock inside the dialog.
    type('Passphrase', POISON.passphrase, dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    await within(dialog).findByLabelText('User ID', {}, { timeout: 10_000 });
    type('Name', 'Joint account', dialog);
    type('User ID', POISON.user, dialog);
    type('Password', POISON.password, dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await screen.findByText('All details saved.');
    const state = fake.snapshot();
    const login = (state.provider_logins ?? [])[0];
    expect(login).toMatchObject({ provider: 'pnb', label: 'Joint account', user_id: session.user!.id });
    const secrets = (state.provider_login_secrets ?? []).filter((s) => s.login_id === login.id);
    expect(secrets.map((s) => s.field).sort()).toEqual(['password', 'username']);
    // The stored ciphertext opens with the vault for this login and field only.
    const record = fromVaultKeysRow((state.vault_keys ?? [])[0] as never);
    const vault = await unlockVault(session.user!.id, record, POISON.passphrase);
    const pw = secrets.find((s) => s.field === 'password')!;
    expect(await vault.decryptField(login.id as string, 'password', fromSecretRow(pw as never))).toBe(POISON.password);
    await expect(vault.decryptField(login.id as string, 'username', fromSecretRow(pw as never))).rejects.toThrow();
    const ctBefore = pw.ct;
    const userCtBefore = secrets.find((s) => s.field === 'username')!.ct;

    // Edit: a new password, the user ID left blank keeps it.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Punjab National Bank, Joint account' }));
    const edit = await screen.findByRole('dialog');
    type('Name', 'Joint', edit);
    type('Password', POISON.newPassword, edit);
    fireEvent.click(within(edit).getByRole('button', { name: 'Save' }));
    await screen.findByText('Joint');
    const after = (fake.snapshot().provider_login_secrets ?? []).filter((s) => s.login_id === login.id);
    expect(after).toHaveLength(2);
    expect(after.find((s) => s.field === 'username')!.ct).toBe(userCtBefore);
    const newPw = after.find((s) => s.field === 'password')!;
    expect(newPw.ct).not.toBe(ctBefore);
    expect(await vault.decryptField(login.id as string, 'password', fromSecretRow(newPw as never))).toBe(POISON.newPassword);

    // Delete, with confirmation. The secrets go with it.
    const deleteButton = screen.getByRole('button', { name: 'Delete Punjab National Bank, Joint' });
    deleteButton.focus();
    fireEvent.click(deleteButton);
    const confirm = await screen.findByRole('dialog');
    expect(within(confirm).getByText('Delete Punjab National Bank, Joint?')).toBeInTheDocument();
    // A slow reload: focus must not land on the deleted card's button and then fall to the page.
    fake.configure({ latencyMs: 300 });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete login' }));
    await screen.findByText('No logins yet. Add one to let the Android app read your balances.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add login' })).toHaveFocus());
    fake.configure({ latencyMs: undefined });
    expect(fake.snapshot().provider_logins ?? []).toHaveLength(0);
    expect(fake.snapshot().provider_login_secrets ?? []).toHaveLength(0);
  }, 90_000);

  it('re-reads the vault key before encrypting, and saves nothing when another device replaced it', async () => {
    await createVaultInUi();
    document.body.innerHTML = '';
    render(<Shell page="accounts" />);
    await screen.findByText('No logins yet. Add one to let the Android app read your balances.');
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Punjab National Bank' }));
    type('Passphrase', POISON.passphrase, dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    await within(dialog).findByLabelText('User ID', {}, { timeout: 10_000 });
    // Another device resets the vault while this one is unlocked: the key this tab holds is gone.
    const other = await createVault(session.user!.id, 'made-up-other-device-passphrase');
    other.vault.lock();
    await (session.db as Db).from('vault_keys').update(toVaultKeysRow(other.record) as never).eq('user_id', session.user!.id);
    type('Name', 'Joint account', dialog);
    type('User ID', POISON.user, dialog);
    type('Password', POISON.password, dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    // The vault locks with the new key, which closes the dialog and drops what was typed. The
    // reason stays on the page as an alert.
    expect(await screen.findByRole('alert', {}, { timeout: 10_000 })).toHaveTextContent('The vault changed on another device. Look at it again and retry.');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.snapshot().provider_logins ?? []).toHaveLength(0);
    expect(fake.snapshot().provider_login_secrets ?? []).toHaveLength(0);
  }, 60_000);

  it('another user cannot read the logins, even as an admin of the same family', async () => {
    await createVaultInUi();
    const owner = session.user!.id;
    const vault = (fake.snapshot().vault_keys ?? [])[0];
    expect(vault.user_id).toBe(owner);
    // Ravi is in Asha's family. The fake applies the owner-only policy, as the schema does.
    await fake.auth.signInWithPassword({ email: 'ravi@example.com', password: PREVIEW_PASSWORD });
    const { data } = await (fake as unknown as Db).from('vault_keys').select('user_id');
    expect(data).toEqual([]);
  }, 30_000);
});
