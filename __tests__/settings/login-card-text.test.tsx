/**
 * kupraki's report: in Settings > Accounts, each login card listed every account the login reads,
 * each with its internal id in brackets ("Reads HDFC Bank savings (hdfc.sb-...), ..."). A card now
 * shows only what a person acts on: the login's name, what is not saved, how the app logs in, a
 * pause, what is left to type in, and Edit and Delete. Asha's logins are the dev preview's
 * made-up ones (lib/dev-preview/preview-data.ts previewLogins).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/settings/accounts', useSearchParams: () => new URLSearchParams() }));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));
const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));
import { SettingsShell } from '@/components/settings/settings-shell';
import { AccountsSettings } from '@/components/settings/accounts-settings';
import { VaultProvider } from '@/components/vault/vault-provider';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_LOGIN_IDS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { listProviderLogins } from '@/lib/db/provider-logins';
import type { Db } from '@/lib/db/types';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';

blockNetwork();

let fake: FakeSupabase;
const OLD_LOGIN = '00000000-0000-4000-8000-000000499999';

beforeEach(async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  sessionStorage.clear();
  fake = new FakeSupabase(memoryStorage(), () => {
    const seed = previewSeed({ history: true, typed: true, logins: true });
    // A login saved for a provider the app no longer has, which once read "Reads nothing yet."
    const hdfc = seed.provider_logins!.find((l) => l.id === PREVIEW_LOGIN_IDS.hdfc)!;
    seed.provider_logins!.push({ ...hdfc, id: OLD_LOGIN, provider: 'old_bank', label: 'Old' });
    return seed;
  });
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email: 'asha@example.com' };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function renderAccounts() {
  render(
    <VaultProvider db={session.db as Db} userId={session.user?.id ?? null} verifyPassword={() => Promise.resolve(true)}>
      <SettingsShell selected="accounts">
        <AccountsSettings />
      </SettingsShell>
    </VaultProvider>,
  );
}

/** The card (list item) that holds a login's Edit button. */
async function card(login: string): Promise<HTMLElement> {
  const edit = await screen.findByRole('button', { name: `Edit ${login}` }, { timeout: 3_000 });
  return edit.closest('li') as HTMLElement;
}

describe('Settings > Accounts login card', () => {
  it('lists no account the login reads and no internal id', async () => {
    renderAccounts();
    const hdfc = await card('HDFC Bank, Savings');
    const lists = screen.getAllByRole('list').map((l) => l.textContent ?? '').join('\n');
    expect(lists).not.toMatch(/\bReads\b/);
    expect(lists).not.toMatch(/Will read/);
    // The made-up refs of Asha's HDFC accounts, and the account names the Reads line listed.
    expect(lists).not.toMatch(/hdfc\.(sb|fd)-preview/);
    expect(within(hdfc).queryByText(/HDFC Bank fixed deposit/)).toBeNull();
    expect(within(hdfc).queryByText(/HDFC Bank savings/)).toBeNull();
  });

  it('keeps what a person acts on or must know', async () => {
    renderAccounts();
    const hdfc = await card('HDFC Bank, Savings');
    expect(within(hdfc).getByText('HDFC Bank')).toBeInTheDocument();
    expect(within(hdfc).getByText('Savings')).toBeInTheDocument();
    expect(within(hdfc).getByText('All details saved.')).toBeInTheDocument();
    expect(within(hdfc).getByText('Logs in:')).toBeInTheDocument();
    expect(within(hdfc).getByRole('button', { name: 'Change how the app logs in to HDFC Bank, Savings' })).toBeInTheDocument();
    expect(within(hdfc).getByRole('button', { name: 'Delete HDFC Bank, Savings' })).toBeInTheDocument();

    const tata = await card('Tata AIA Life, Policy');
    expect(within(tata).getByText('Not saved: Date of birth (DD/MM/YYYY).')).toBeInTheDocument();

    const groww = await card('Groww, Investments');
    expect(within(groww).getByText('This login does not read bonds and US stocks. Add those under Accounts you type in.')).toBeInTheDocument();

    const kotak = await card('Kotak Mahindra Bank, Salary');
    expect(within(kotak).getByText('The app cannot read this login yet. To count what it holds now, add an account under Accounts you type in.')).toBeInTheDocument();

    const pnb = await card('Punjab National Bank, Joint account');
    expect(await within(pnb).findByText(/after a security prompt on/)).toBeInTheDocument();
  });

  it('shows a login for a provider no longer in the app with only what to do about it', async () => {
    renderAccounts();
    await card('HDFC Bank, Savings');
    const old = screen.getByText('This provider is not in the app any more. You can delete the login.').closest('li') as HTMLElement;
    expect(old.textContent).not.toMatch(/Reads|Will read|nothing yet/);
    expect(within(old).getByRole('button', { name: /^Delete / })).toBeInTheDocument();
  });

  it('no longer loads the holdings a login reads', async () => {
    const from = vi.spyOn(fake, 'from');
    const result = await listProviderLogins(fake as unknown as Db, session.user!.id);
    expect(result.ok).toBe(true);
    expect(from.mock.calls.map((c) => c[0])).not.toContain('holdings');
    if (result.ok) for (const l of result.value) expect(l).not.toHaveProperty('holdings');
  });
});
