/**
 * The login-mode choice on a Settings > Accounts card: which providers offer it, a save that
 * fails, and a cap the engine set after a bank's security prompt (options above it paused, the
 * cool-off date, and the raise once it has passed). Made-up rows on the dev preview's fake.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LoginModeControl } from '@/components/settings/login-mode-control';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import type { Db } from '@/lib/db/types';
import { t } from '@/lib/i18n';
import { offeredLoginModes, PROVIDERS, providerById, type ProviderEntry } from '@/lib/providers/registry';

const DAY = 24 * 60 * 60 * 1000;
// Local noon, so the dates the control prints are the same in every time zone.
const NOW = new Date(2026, 11, 20, 12, 0, 0).getTime();
let fake: FakeSupabase;
let loginId: string;

beforeEach(async () => {
  localStorage.clear();
  fake = new FakeSupabase(memoryStorage(), previewSeed);
  const { data } = await fake.auth.signInWithPassword({ email: 'asha@example.com', password: PREVIEW_PASSWORD });
  const userId = (data as { user: { id: string } }).user.id;
  const member = fake.snapshot().family_members.find((m) => m.user_id === userId && m.status === 'active')!;
  const ins = await (fake as unknown as Db).from('provider_logins').insert({ member_id: member.id, provider: 'hdfc', label: 'Savings' }).select('id');
  loginId = (ins.data as { id: string }[])[0].id;
});

const db = () => fake as unknown as Db;
const hdfc = providerById('hdfc') as ProviderEntry;
const row = () => (fake.snapshot().provider_logins ?? []).find((l) => l.id === loginId)!;
/** Edits the fake's stored state (snapshot() returns a copy). */
function edit(change: (state: ReturnType<FakeSupabase['snapshot']>) => void) {
  const state = fake.snapshot();
  change(state);
  fake.reset(state);
}

describe('which providers offer a choice', () => {
  it('a ported reader offers typing up to its maxLoginMode; a planned provider offers typing only', () => {
    expect(offeredLoginModes(hdfc)).toEqual(['user_types', 'autofill', 'auto']);
    for (const p of PROVIDERS) {
      const offered = offeredLoginModes(p);
      expect(offered[0]).toBe('user_types');
      if (p.reader !== 'ported' || p.method !== 'webview') expect(offered).toEqual(['user_types']);
      else expect(offered[offered.length - 1]).toBe(p.maxLoginMode);
    }
  });

  it('shows nothing for a provider with no choice', () => {
    const planned = PROVIDERS.find((p) => p.reader === 'planned')!;
    const { container } = render(<LoginModeControl db={db()} loginId={loginId} loginName="Planned, Savings" mode="user_types" provider={planned} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('saving', () => {
  it('a failed save keeps the saved choice checked and says so', async () => {
    edit((st) => (st.offline = true));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    const group = screen.getByRole('radiogroup', { name: 'How the app logs in to HDFC Bank, Savings' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Fill my login and log in' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t('accounts.error.network'));
    expect(within(group).getByRole('radio', { name: 'I type the login' })).toBeChecked();
    expect(group.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    edit((st) => (st.offline = false));
    expect(row().login_mode).toBe('user_types');
  });

  it('a saved choice is announced, and the chosen option stays checked, enabled and focused while it saves', async () => {
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    const radio = screen.getByRole('radio', { name: 'Fill my login and log in' });
    radio.focus();
    fireEvent.click(radio);
    expect(radio).toBeChecked();
    expect(radio).toBeEnabled();
    expect(document.activeElement).toBe(radio);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved: Fill my login and log in.');
    expect(row().login_mode).toBe('auto');
    expect(document.activeElement).toBe(radio);
  });

  it('the whole option card is the tap target', () => {
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    const radio = screen.getByRole('radio', { name: 'Fill my login, I tap Login' });
    expect(radio.closest('label')).toHaveClass('min-h-11');
  });
});

describe('after a security prompt capped the login', () => {
  function cap(promptAt: number, blockedUntil: number) {
    edit((st) => Object.assign((st.provider_logins ?? []).find((l) => l.id === loginId)!, {
      login_mode: 'autofill',
      login_mode_cap: 'user_types',
      login_cap_reason: 'security_prompt',
      login_cap_set_at: new Date(promptAt).toISOString(),
      login_cap_blocked_until: new Date(blockedUntil).toISOString(),
    }));
  }

  it('pauses the faster options and names the day the cool-off ends', async () => {
    cap(NOW - DAY, NOW + 6 * DAY);
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const notice = await screen.findByTestId(`login-mode-cap-${loginId}`);
    expect(notice).toHaveTextContent('The bank showed a security prompt on 19 Dec 2026');
    expect(notice).toHaveTextContent('You can allow filling your login again from 26 Dec 2026.');
    expect(screen.queryByRole('button', { name: /Allow filling my login again/ })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeDisabled();
    // Each paused option says so where it is, and the group points to the notice.
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).toHaveAccessibleDescription(/^Paused\./);
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(/security prompt on 19 Dec 2026/);
    expect(screen.getByRole('radio', { name: 'Fill my login and log in' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'I type the login' })).toBeEnabled();
  });

  it('once the cool-off is over, the raise button lifts the cap, says so, and puts focus on the choice', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Allow filling my login again for HDFC Bank, Savings' }));
    await waitFor(() => expect(screen.queryByTestId(`login-mode-cap-${loginId}`)).toBeNull());
    expect(row().login_mode_cap).toBeNull();
    const chosen = screen.getByRole('radio', { name: 'Fill my login, I tap Login' });
    expect(chosen).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Fill my login and log in' })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent('Filling your login is allowed again.');
    expect(document.activeElement).toBe(chosen);
  });

  it('a cap the app could not read shows no made-up cool-off date, only Check again', async () => {
    edit((st) => (st.offline = true));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const notice = await screen.findByTestId(`login-mode-cap-${loginId}`);
    expect(notice).toHaveTextContent("the app could not check this login's setting");
    expect(notice).not.toHaveTextContent(/from \d/);
    expect(screen.getByRole('button', { name: 'Check again for HDFC Bank, Savings' })).toBeInTheDocument();
    edit((st) => (st.offline = false));
    fireEvent.click(screen.getByRole('button', { name: 'Check again for HDFC Bank, Savings' }));
    await waitFor(() => expect(screen.queryByTestId(`login-mode-cap-${loginId}`)).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Checked.');
  });
});

vi.setConfig({ testTimeout: 20_000 });
