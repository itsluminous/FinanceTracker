/**
 * kupraki's v0.0.1 report: Refresh opened the HDFC page and then only waited. It never asked for
 * the vault passphrase and never filled the saved login.
 *
 * Cause: every login was saved with the database default login_mode 'user_types' ("I type the
 * login"), and the app had no way to change it, so a run never needed the vault and the engine
 * typed nothing (by design for that mode). Settings now offers the choice, and (kupraki's answer)
 * a new login starts at "Fill my login, I tap Login" where its provider offers it. These tests drive the app's own paths end to end:
 * Settings > Accounts saves an HDFC login on the dev preview's fake Supabase (which applies the
 * same column default), the refresh controller loads it through productionRefreshDeps, and the
 * real HDFC adapter runs on the engine's fake host over the SYNTHETIC HDFC pages. Every value is
 * made up and nothing contacts Supabase or HDFC (blockNetwork).
 */
import { format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/settings/accounts', useSearchParams: () => new URLSearchParams() }));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));
const session: { db: unknown; user: { id: string; email: string } | null } = { db: null, user: null };
vi.mock('@/components/auth-handler', () => ({ useSession: () => session }));
import { SettingsShell } from '@/components/settings/settings-shell';
import { AccountsSettings } from '@/components/settings/accounts-settings';
import { VaultSettings } from '@/components/settings/vault-settings';
import { VaultProvider } from '@/components/vault/vault-provider';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { fromVaultKeysRow, unlockVault } from '@/lib/vault';
import { capHoldFor, DELETED_CAP_KEY } from '@/lib/refresh-ui/deleted-cap-hold';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { capAfterSecurityPrompt, FakeClock, MemoryRefreshStore, MemoryResultSink, type SecretRef, type SecretResolver } from '@/lib/refresh';
import { hdfcAdapter } from '@/lib/refresh/adapters/hdfc';
import type { FakeHost } from '@/lib/refresh/testing/fake-host';
import { hdfcHost, hdfcPerson, SEL as HDFC_SEL } from '@/lib/refresh/testing/hdfc-scenario';
import { SENTINEL } from '@/lib/refresh/testing/scenario';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';
import { productionRefreshDeps } from '@/lib/refresh-ui/production-deps';
import { vaultUnlocker } from '@/lib/refresh-ui/vault-resolver';
import { TestBankPage } from '@/lib/refresh-ui/testing/test-deps';
import type { RefreshDeps, RefreshPlatform } from '@/lib/refresh-ui/deps';
import { useRefreshController, type RefreshController } from '@/hooks/use-refresh-controller';

blockNetwork();

const PASSPHRASE = 'made-up vault passphrase for this test 41';
let fake: FakeSupabase;

const verify = (password: string) => Promise.resolve(fake.checkPassword(session.user!.email, password));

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
  fake = new FakeSupabase(memoryStorage(), previewSeed);
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  session.db = fake as unknown as Db;
  session.user = { id: (data as { user: { id: string } }).user.id, email: 'asha@example.com' };
});

afterEach(() => {
  // Unmount first: an open sheet lives in a portal, and clearing the body under it breaks React's own removal.
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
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

/** Sets up the vault and saves one HDFC login with made-up values, as a person does in Settings. */
async function addHdfcLoginInSettings(pick?: string): Promise<string> {
  const { unmount } = render(<Shell page="vault" />);
  await screen.findByRole('form', { name: 'Set up the vault' });
  type('New passphrase', PASSPHRASE);
  type('Type it again', PASSPHRASE);
  type('Your sign-in password', PREVIEW_PASSWORD);
  fireEvent.click(screen.getByRole('button', { name: 'Create vault' }));
  await screen.findByRole('button', { name: 'Lock now' }, { timeout: 10_000 });
  unmount();
  document.body.innerHTML = '';
  render(<Shell page="accounts" />);
  await screen.findByText('No logins yet. Add one to let the Android app read your balances.');
  fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
  fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
  type('Passphrase', PASSPHRASE, dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
  await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
  type('Name', 'Savings', dialog);
  type('Customer ID', SENTINEL.username, dialog);
  type('Password', SENTINEL.password, dialog);
  // The Add dialog offers the three modes, as BankrollTracker's login card does, starting at filling.
  const modes = within(dialog).getByRole('group', { name: 'How the app logs in' });
  expect(within(modes).getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
  // HDFC's warning is read with the group (D1-A3, D2-A2).
  expect(modes).toHaveAccessibleDescription(/HDFC has asked for a password reset/);
  if (pick) fireEvent.click(within(modes).getByRole('radio', { name: pick }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
  await screen.findByText('All details saved.');
  const login = (fake.snapshot().provider_logins ?? [])[0];
  expect(login).toMatchObject({ provider: 'hdfc', label: 'Savings' });
  return login.id as string;
}

interface Rig {
  clock: FakeClock;
  deps: RefreshDeps;
  hosts: FakeHost[];
  unlockCalls: number;
  /** What the vault resolver handed the host for each fill (the host's own log redacts values). */
  resolved: Array<{ loginId: string; field: string; value: string }>;
}

/** The engine's store as in the app for login policies (the cap goes to provider_logins via appPolicyStore); runs stay in memory. */
class AppPolicyMemoryStore extends MemoryRefreshStore {
  override getLoginPolicy(loginId: string) {
    return appPolicyStore(session.db as Db).getLoginPolicy(loginId);
  }
  override setLoginPolicy(policy: Parameters<MemoryRefreshStore['setLoginPolicy']>[0]) {
    return appPolicyStore(session.db as Db).setLoginPolicy(policy);
  }
}

/** productionRefreshDeps over the same fake, as AppRefresh wires it, with the synthetic HDFC pages. */
function refreshRig(o: { landing?: 'dashboard' | 'reset-modal'; store?: MemoryRefreshStore; personTypes?: boolean } = {}): Rig {
  const clock = new FakeClock(Date.UTC(2026, 11, 20, 4, 0, 0));
  const r: Rig = { clock, deps: undefined as unknown as RefreshDeps, hosts: [], unlockCalls: 0, resolved: [] };
  const db = session.db as Db;
  const platform: RefreshPlatform = {
    device: 'Test device',
    adapters: [hdfcAdapter],
    createHost: (secrets: SecretResolver) => {
      const tracked: SecretResolver = {
        async resolve(ref: SecretRef, signal?: AbortSignal) {
          resolving++;
          try {
            const value = await secrets.resolve(ref, signal);
            r.resolved.push({ loginId: ref.loginId, field: ref.field, value });
            return value;
          } finally {
            resolving--;
          }
        },
      };
      const ids = (fake.snapshot().provider_logins ?? []).map((l) => l.id as string);
      const h = hdfcHost(clock, { secrets: tracked, proceedHere: false, otp: false, landing: o.landing ?? 'dashboard' }, ids);
      // The person at the bank page: taps Login, but never types the login (the app's job, or nobody's).
      hdfcPerson(clock, h, { typesCredentials: o.personTypes ?? false, tapsSignIn: true, typesOtp: false });
      r.hosts.push(h);
      return h;
    },
    BankPage: TestBankPage,
  };
  const unlock = {
    requestUnlock: async () => {
      r.unlockCalls++;
      const row = (fake.snapshot().vault_keys ?? [])[0];
      return unlockVault(session.user!.id, fromVaultKeysRow(row as never), PASSPHRASE);
    },
  };
  r.deps = {
    ...productionRefreshDeps({ client: db, userId: session.user!.id, platform, getUnlockedVault: vaultUnlocker(db, unlock) }),
    store: o.store ?? new MemoryRefreshStore(),
    sink: new MemoryResultSink(),
    clock,
    refreshLogs: null,
  };
  return r;
}

type H = { current: RefreshController };
const viewOf = (h: H) => (h.current.state.phase === 'running' || h.current.state.phase === 'finished' ? h.current.state.view : null);
const flush = () => new Promise((res) => setTimeout(res, 0));
/** Resolves in flight (the fake read and the WebCrypto decrypt): the clock waits for them. */
let resolving = 0;

async function runToEnd(r: Rig, hook: H, onTick: () => void): Promise<void> {
  await act(() => hook.current.open());
  expect(hook.current.state).toMatchObject({ phase: 'ready' });
  act(() => {
    void hook.current.start('full');
  });
  let idle = 0;
  for (let i = 0; i < 20_000; i++) {
    await act(async () => {
      await flush();
    });
    onTick();
    if (hook.current.state.phase === 'finished') return;
    let advanced = false;
    await act(async () => {
      advanced = resolving === 0 && r.clock.advanceToNext();
      await flush();
    });
    if (advanced) {
      idle = 0;
      continue;
    }
    await act(async () => {
      await new Promise((res) => setTimeout(res, 5));
    });
    if (++idle > 400) throw new Error(`stuck: ${JSON.stringify({ phase: hook.current.state.phase, url: r.hosts[0]?.currentUrl })}`);
  }
  throw new Error('too many steps');
}

/** Opens the login card's sheet with Change (option D) and returns its options. */
async function openModeSheet(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /^Change how the app logs in to / }));
  const sheet = await screen.findByRole('dialog', { name: /^How the app logs in to / });
  return within(sheet).findByRole('radiogroup', { name: 'How the app logs in' });
}
const lineOf = (id: string) => screen.getByTestId(`login-mode-line-${id}`);

const fillsOf = (hosts: FakeHost[]) => hosts.flatMap((h) => h.log.filter((a): a is { op: 'fill'; url: string; selector: string; value: string } => a.op === 'fill'));

describe('kupraki v0.0.1: Refresh never asked for the vault and never filled HDFC', () => {
  it('kupraki\'s answer: a new HDFC login saved in Settings starts at "Fill my login, I tap Login", so Refresh asks for the vault and fills it', async () => {
    const id = await addHdfcLoginInSettings();
    // The app writes the mode on insert; the database default (user_types) is left as it is.
    expect((fake.snapshot().provider_logins ?? [])[0].login_mode).toBe('autofill');
    expect(lineOf(id)).toHaveTextContent('Logs in: Fill my login, I tap Login');
    const group = await openModeSheet();
    expect(within(group).getAllByRole('radio').map((x) => (x as HTMLInputElement).value)).toEqual(['user_types', 'autofill', 'auto']);
    expect(within(group).getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();

    const r = refreshRig();
    const { result } = renderHook(() => useRefreshController(r.deps));
    const loginPrompts: string[] = [];
    await runToEnd(r, result, () => {
      const p = viewOf(result)?.prompt;
      const seen = p?.kind === 'login' ? (p.loginHelp ?? 'type it') : null;
      if (seen && loginPrompts[loginPrompts.length - 1] !== seen) loginPrompts.push(seen);
    });
    expect(r.unlockCalls).toBe(1);
    // Each login prompt of the run, in order: tap Login on the form the app filled, then HDFC's
    // own next step (nothing to fill). Neither says "type your login".
    expect(loginPrompts).toEqual(['tap_login', 'finish']);
    // The saved ciphertext was decrypted for this login only, at the fill, and typed into HDFC's two fields.
    expect(r.resolved).toEqual([
      { loginId: id, field: 'username', value: SENTINEL.username },
      { loginId: id, field: 'password', value: SENTINEL.password },
    ]);
    expect(fillsOf(r.hosts).map((f) => f.selector)).toEqual([HDFC_SEL.username, HDFC_SEL.password]);
    const steps = viewOf(result)?.summary?.steps.filter((s) => s.loginId === id) ?? [];
    expect(steps.find((s) => s.kind === 'login')).toMatchObject({ status: 'done' });
    // The run moved on past the login: its reads ran.
    expect(steps.some((s) => s.kind === 'read' && s.status === 'done')).toBe(true);
  }, 120_000);

  it('a mode picked for HDFC does not carry over to a provider that cannot run it (D1-C6)', async () => {
    // MF Central fills and hands over, but never runs fully automatic (its reCAPTCHA tick and security
    // answer are the person's). Switching to it starts at its own default, so "Fully automatic" picked
    // for HDFC is neither offered nor saved for MF Central. (ICICI was the example until it gained
    // Fully automatic, pf-icici-full-auto.)
    await addHdfcLoginInSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'How the app logs in' })).getByRole('radio', { name: 'Fully automatic' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Mutual funds' }));
    fireEvent.click(await within(dialog).findByRole('radio', { name: 'MF Central' }));
    await within(dialog).findByLabelText('PAN', {}, { timeout: 10_000 });
    const modes = within(dialog).getByRole('group', { name: 'How the app logs in' });
    expect(within(modes).queryByRole('radio', { name: 'Fully automatic' })).toBeNull();
    expect(within(modes).getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
    type('PAN', SENTINEL.username, dialog);
    type('Password', SENTINEL.password, dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(2));
    expect((fake.snapshot().provider_logins ?? []).find((l) => l.provider === 'mf_central')).toMatchObject({ login_mode: 'autofill' });
  }, 120_000);

  it('ICICI offers Fully automatic, and a new ICICI login still starts at filling (pf-icici-full-auto)', async () => {
    await addHdfcLoginInSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'ICICI Bank' }));
    await within(dialog).findByLabelText('User ID', {}, { timeout: 10_000 });
    const modes = within(dialog).getByRole('group', { name: 'How the app logs in' });
    expect(within(modes).getByRole('radio', { name: 'Fully automatic' })).not.toBeChecked();
    expect(within(modes).getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
  }, 120_000);

  it('a provider that offers only typing shows no mode choice (D1-C6)', async () => {
    // A provider with no reader yet (Angel One) is typed by the person: no mode to choose.
    await addHdfcLoginInSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'How the app logs in' })).getByRole('radio', { name: 'Fully automatic' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Stocks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Angel One' }));
    await within(dialog).findByLabelText('Client ID', {}, { timeout: 10_000 });
    expect(within(dialog).queryByRole('group', { name: 'How the app logs in' })).toBeNull();
  }, 120_000);

  it('Groww asks for the email, the login password and the PIN, and offers fully automatic (pf-full-auto-all)', async () => {
    await addHdfcLoginInSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Stocks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Groww' }));
    await within(dialog).findByLabelText('Email', {}, { timeout: 10_000 });
    expect(within(dialog).getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(within(dialog).getByLabelText('PIN')).toHaveAttribute('type', 'password');
    const modes = within(dialog).getByRole('group', { name: 'How the app logs in' });
    expect(within(modes).getByRole('radio', { name: 'Fully automatic' })).toBeInTheDocument();
    // A new login starts at filling, as for every provider; fully automatic is the person's pick.
    expect(within(modes).getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
    type('Email', SENTINEL.username, dialog);
    type('Password', 'made-up-login-pass', dialog);
    type('PIN', '4826', dialog);
    fireEvent.click(within(modes).getByRole('radio', { name: 'Fully automatic' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(2));
    const groww = (fake.snapshot().provider_logins ?? []).find((l) => l.provider === 'groww') as { id: string; login_mode: string };
    expect(groww.login_mode).toBe('auto');
    const fields = (fake.snapshot().provider_login_secrets ?? []).filter((r) => r.login_id === groww.id).map((r) => r.field).sort();
    expect(fields).toEqual(['login_password', 'password', 'username']);
    // Saved encrypted: no typed value is in the stored rows.
    expect(JSON.stringify(fake.snapshot().provider_login_secrets)).not.toContain('made-up-login-pass');
  }, 120_000);

  it('while the Add dialog saves, its mode radios stay focusable and keep the choice (D1-A4, D2-A2)', async () => {
    await addHdfcLoginInSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    type('Customer ID', SENTINEL.username, dialog);
    type('Password', SENTINEL.password, dialog);
    const modes = within(dialog).getByRole('group', { name: 'How the app logs in' });
    const auto = within(modes).getByRole('radio', { name: 'Fully automatic' });
    fireEvent.click(auto);
    auto.focus();
    fake.configure({ latencyMs: 40 });
    fireEvent.submit(within(dialog).getByRole('form', { name: 'Add a login' }));
    await vi.waitFor(() => expect(auto).toHaveAttribute('aria-disabled', 'true'));
    expect(auto).toHaveFocus();
    expect(auto).not.toBeDisabled();
    fireEvent.click(within(modes).getByRole('radio', { name: 'I type the login' }));
    expect(auto).toBeChecked();
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(2), { timeout: 10_000 });
    fake.configure({ latencyMs: 0 });
    expect((fake.snapshot().provider_logins ?? [])[1]).toMatchObject({ login_mode: 'auto' });
  }, 120_000);

  it('an unreadable hold record: the Add dialog says the login starts at typing and can be changed after (D2-C6, D2-A5)', async () => {
    await addHdfcLoginInSettings();
    localStorage.setItem(`${DELETED_CAP_KEY}:${session.user!.id}`, '{not json');
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    expect(within(dialog).getByTestId('add-login-mode-held')).toHaveTextContent('This login starts at "I type the login", because the app could not check whether a login of this provider was paused. You can change how it logs in after you save.');
    type('Customer ID', SENTINEL.username, dialog);
    type('Password', SENTINEL.password, dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(2), { timeout: 10_000 });
    expect((fake.snapshot().provider_logins ?? [])[1]).toMatchObject({ login_mode: 'user_types', login_mode_cap: null });
  }, 120_000);

  it('a hold that appears while the Add dialog is open: nothing is saved, the dialog says why, and the next Save saves at typing (D3-C2, D3-A1)', async () => {
    await addHdfcLoginInSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    type('Customer ID', SENTINEL.username, dialog);
    type('Password', SENTINEL.password, dialog);
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'How the app logs in' })).getByRole('radio', { name: 'Fully automatic' }));
    // Another tab deletes a capped HDFC login now.
    localStorage.setItem(`${DELETED_CAP_KEY}:${session.user!.id}`, JSON.stringify({ hdfc: { until: Date.now() + 6 * 24 * 3600_000, promptAt: Date.now() - 24 * 3600_000 } }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('How this login starts has changed. Check "How the app logs in", then tap Save login again.');
    expect(fake.snapshot().provider_logins ?? []).toHaveLength(1);
    expect(within(dialog).getByTestId('add-login-mode-held')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(2), { timeout: 10_000 });
    expect((fake.snapshot().provider_logins ?? [])[1]).toMatchObject({ login_mode: 'user_types', login_mode_cap: 'user_types' });
  }, 120_000);

  it('a hold that ends while the Add dialog is open: nothing is saved, the radios come back, and the next Save keeps the choice (D3-C2)', async () => {
    await addHdfcLoginInSettings();
    localStorage.setItem(`${DELETED_CAP_KEY}:${session.user!.id}`, JSON.stringify({ hdfc: { until: Date.now() + 6 * 24 * 3600_000, promptAt: Date.now() - 24 * 3600_000 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    type('Customer ID', SENTINEL.username, dialog);
    type('Password', SENTINEL.password, dialog);
    expect(within(dialog).getByTestId('add-login-mode-held')).toBeInTheDocument();
    localStorage.removeItem(`${DELETED_CAP_KEY}:${session.user!.id}`);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('How this login starts has changed.');
    expect(fake.snapshot().provider_logins ?? []).toHaveLength(1);
    expect(within(within(dialog).getByRole('group', { name: 'How the app logs in' })).getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(2), { timeout: 10_000 });
    expect((fake.snapshot().provider_logins ?? [])[1]).toMatchObject({ login_mode: 'autofill', login_mode_cap: null });
  }, 120_000);

  it('switched to "I type the login" in Settings: the run asks for nothing, fills nothing and waits on the page (v0.0.1\'s behaviour, now chosen)', async () => {
    const id = await addHdfcLoginInSettings();
    fireEvent.click(within(await openModeSheet()).getByRole('radio', { name: 'I type the login' }));
    await vi.waitFor(() => expect((fake.snapshot().provider_logins ?? [])[0].login_mode).toBe('user_types'));
    const r = refreshRig();
    const { result } = renderHook(() => useRefreshController(r.deps));
    let sawLoginHint = false;
    let sawFilledHint = false;
    await runToEnd(r, result, () => {
      const p = viewOf(result)?.prompt;
      if (p?.kind === 'login') sawLoginHint = true;
      if (p?.kind === 'login' && p.loginHelp) sawFilledHint = true;
    });
    expect(r.unlockCalls).toBe(0);
    expect(r.resolved).toEqual([]);
    expect(fillsOf(r.hosts)).toEqual([]);
    expect(sawLoginHint).toBe(true);
    // Nothing was filled, so the bar keeps the type-it-yourself hint.
    expect(sawFilledHint).toBe(false);
    const step = viewOf(result)?.summary?.steps.find((s) => s.loginId === id && s.kind === 'login');
    expect(step).toMatchObject({ status: 'failed', errorCode: 'login_timeout' });
  }, 120_000);

  it('as in BankrollTracker: a "Fully automatic" login whose login hits HDFC\'s password-reset prompt runs as "I type the login" next time, and its card says so', async () => {
    const id = await addHdfcLoginInSettings('Fully automatic');
    expect((fake.snapshot().provider_logins ?? [])[0].login_mode).toBe('auto');
    expect(lineOf(id)).toHaveTextContent('Logs in: Fully automatic');
    const store = new AppPolicyMemoryStore();

    const first = refreshRig({ landing: 'reset-modal', store });
    const one = renderHook(() => useRefreshController(first.deps));
    await runToEnd(first, one.result, () => {});
    expect(first.unlockCalls).toBe(1);
    expect(viewOf(one.result)?.summary?.steps.find((x) => x.loginId === id && x.kind === 'login')).toMatchObject({ status: 'failed', errorCode: 'security_prompt' });
    one.unmount();
    // The cap is on the login's own row, so every device sees the switch.
    const capped = (fake.snapshot().provider_logins ?? [])[0];
    expect(capped).toMatchObject({ login_mode: 'auto', login_mode_cap: 'user_types' });
    // The card that stayed on screen during the run already says so (D1-C2).
    await vi.waitFor(() => expect(lineOf(id)).toHaveTextContent('Logs in: I type the login Paused'));
    // In the machine's own time zone, as the card prints it (D1-C4).
    const promptDay = format(new Date(Date.parse(String(capped.login_cap_set_at))), 'd MMM yyyy');

    cleanup();
    render(<Shell page="accounts" />);
    await vi.waitFor(() => expect(lineOf(id)).toHaveTextContent('Logs in: I type the login Paused'));
    expect(screen.getByTestId(`login-mode-${id}`)).toHaveTextContent(`Switched to "I type the login" after a security prompt on ${promptDay}.`);

    const second = refreshRig({ store, personTypes: true });
    const two = renderHook(() => useRefreshController(second.deps));
    // The failed login is skipped until the person clears it (kupraki, 21 Dec 2026).
    await act(() => two.result.current.open());
    expect(two.result.current.blocks.map((b) => [b.loginId, b.cause])).toEqual([[id, 'login_failed']]);
    expect(await act(() => two.result.current.clearBlock(id))).toBe(true);
    await runToEnd(second, two.result, () => {});
    expect(second.unlockCalls).toBe(0);
    expect(second.resolved).toEqual([]);
    expect(fillsOf(second.hosts)).toEqual([]);
    expect(viewOf(two.result)?.summary?.steps.find((x) => x.loginId === id && x.kind === 'login')).toMatchObject({ status: 'done' });
  }, 120_000);

  it('a capped login deleted and added again inside its cool-off starts at "I type the login" (R3-S1)', async () => {
    const first = await addHdfcLoginInSettings();
    const now = Date.now();
    const state = fake.snapshot();
    Object.assign((state.provider_logins ?? []).find((l) => l.id === first)!, {
      login_mode_cap: 'user_types',
      login_cap_reason: 'security_prompt',
      login_cap_set_at: new Date(now - 60_000).toISOString(),
      login_cap_blocked_until: new Date(now + 7 * 24 * 3600_000).toISOString(),
    });
    fake.reset(state);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete HDFC Bank, Savings' }));
    const confirm = await screen.findByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toEqual([]));
    fireEvent.click(await screen.findByRole('button', { name: 'Add login' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Banks' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'HDFC Bank' }));
    if (within(dialog).queryByLabelText('Passphrase')) {
      type('Passphrase', PASSPHRASE, dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    }
    await within(dialog).findByLabelText('Customer ID', {}, { timeout: 10_000 });
    type('Name', 'Savings', dialog);
    type('Customer ID', SENTINEL.username, dialog);
    type('Password', SENTINEL.password, dialog);
    // Under the hold no faster mode is offered, and the dialog says why (D1-C3, D1-S2).
    expect(within(dialog).queryByRole('radio', { name: 'Fully automatic' })).toBeNull();
    expect(within(dialog).queryByRole('radio', { name: 'Fill my login, I tap Login' })).toBeNull();
    // No date: the database starts the new login's 7-day cool-off when it saves it (D2-S2).
    expect(within(dialog).getByTestId('add-login-mode-held')).toHaveTextContent('A login of this provider was paused after a security prompt, so this one starts at "I type the login". Filling stays paused for at least 7 days after you save it. The login\'s card shows when you can allow filling again.');
    expect(within(dialog).getByRole('group', { name: 'How the app logs in' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save login' })).toHaveAccessibleDescription(/starts at "I type the login"/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save login' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toHaveLength(1));
    const again = (fake.snapshot().provider_logins ?? [])[0];
    expect(again.login_mode).toBe('user_types');
    // The cap is on the new row, in the insert itself (R4-S1, R5-C6): Settings shows it paused and
    // refuses filling in one tap.
    expect(again.login_mode_cap).toBe('user_types');
    expect(again.login_cap_reason).toBe('security_prompt');
    expect(Date.parse(String(again.login_cap_blocked_until))).toBeGreaterThan(now + 6 * 24 * 3600_000);
    await screen.findByTestId(`login-mode-${again.id}`);
    await vi.waitFor(() => expect(lineOf(String(again.id))).toHaveTextContent('Logs in: I type the login Paused'));
    const sheet = await openModeSheet();
    await screen.findByTestId(`login-mode-cap-${again.id}`);
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Fill my login, I tap Login' }));
    expect(screen.getByRole('status')).toHaveTextContent('Fill my login, I tap Login is paused.');
    await new Promise((r) => setTimeout(r, 30));
    expect((fake.snapshot().provider_logins ?? [])[0].login_mode).toBe('user_types');
  }, 120_000);

  function capRow(id: string) {
    const now = Date.now();
    const state = fake.snapshot();
    Object.assign((state.provider_logins ?? []).find((l) => l.id === id)!, {
      login_mode_cap: 'user_types',
      login_cap_reason: 'security_prompt',
      login_cap_set_at: new Date(now - 60_000).toISOString(),
      login_cap_blocked_until: new Date(now + 7 * 24 * 3600_000).toISOString(),
    });
    fake.reset(state);
  }
  const refuseHoldWrites = () => {
    const setItem = Storage.prototype.setItem;
    return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith(DELETED_CAP_KEY)) throw new DOMException('full', 'QuotaExceededError');
      return setItem.call(this, k, v);
    });
  };

  it('a capped login the device cannot keep the pause for is not deleted, and the dialog says why (R4-S2, R5-C5)', async () => {
    const id = await addHdfcLoginInSettings();
    capRow(id);
    const spy = refuseHoldWrites();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete HDFC Bank, Savings' }));
    const confirm = await screen.findByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete login' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('this device could not save the pause, so the login was not deleted.');
    expect((fake.snapshot().provider_logins ?? []).map((l) => l.id)).toEqual([id]);
    spy.mockRestore();
    // Closed here, so the test ends with no dialog open.
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }, 120_000);

  it('a vault reset keeps the pause of a capped login, and refuses to remove anything when it cannot (R4-S3, R5-C5)', async () => {
    const id = await addHdfcLoginInSettings();
    capRow(id);
    cleanup();
    document.body.innerHTML = '';
    // A new provider starts with the vault locked, as after a restart.
    render(<Shell page="vault" />);
    const forgot = await screen.findByRole('button', { name: 'Forgot the passphrase?' }, { timeout: 10_000 });
    const spy = refuseHoldWrites();
    fireEvent.click(forgot);
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove logins and start again' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Nothing was removed.');
    expect((fake.snapshot().provider_logins ?? []).map((l) => l.id)).toEqual([id]);
    spy.mockRestore();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove logins and start again' }));
    await vi.waitFor(() => expect(fake.snapshot().provider_logins ?? []).toEqual([]));
    expect(capHoldFor(session.user!.id, 'hdfc', Date.now())).not.toBeNull();
    dialog = screen.queryByRole('dialog') as HTMLElement;
    expect(dialog).toBeNull();
  }, 120_000);

  it('a login saved as "Fill my login" but capped after a security prompt runs as typing: no vault prompt, nothing filled', async () => {
    const id = await addHdfcLoginInSettings();
    expect((fake.snapshot().provider_logins ?? [])[0].login_mode).toBe('autofill');
    const r = refreshRig();
    await r.deps.store.setLoginPolicy(capAfterSecurityPrompt(id, r.clock.now()));
    const { result } = renderHook(() => useRefreshController(r.deps));
    await runToEnd(r, result, () => undefined);
    expect(r.unlockCalls).toBe(0);
    expect(r.resolved).toEqual([]);
    expect(fillsOf(r.hosts)).toEqual([]);
    const step = viewOf(result)?.summary?.steps.find((s) => s.loginId === id && s.kind === 'login');
    expect(step).toMatchObject({ status: 'failed', errorCode: 'login_timeout' });
  }, 120_000);
});
