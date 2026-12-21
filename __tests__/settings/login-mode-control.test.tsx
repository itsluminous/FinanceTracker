/**
 * The login-mode choice on a Settings > Accounts card: which providers offer it, a save that
 * fails, and a cap the engine set after a bank's security prompt (options above it paused, the
 * cool-off date, and the raise once it has passed). Made-up rows on the dev preview's fake.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { capAfterSecurityPrompt } from '@/lib/refresh/policy';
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
/** Renders the card's control and opens its sheet with Change, where the options are (option D). */
function renderOpen(ui: React.ReactElement) {
  const r = render(ui);
  const change = screen.queryByRole('button', { name: /^Change how the app logs in to / });
  if (change) fireEvent.click(change);
  return r;
}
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
    const { container } = renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="Planned, Savings" mode="user_types" provider={planned} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('saving', () => {
  it('a failed save keeps the saved choice checked and says so', async () => {
    edit((st) => (st.offline = true));
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    const group = screen.getByRole('radiogroup', { name: 'How the app logs in' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Fully automatic' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t('accounts.error.network'));
    expect(within(group).getByRole('radio', { name: 'I type the login' })).toBeChecked();
    expect(group.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    edit((st) => (st.offline = false));
    expect(row().login_mode).toBe('user_types');
  });

  it('a saved choice is announced, and the chosen option stays checked, enabled and focused while it saves', async () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    const radio = screen.getByRole('radio', { name: 'Fully automatic' });
    radio.focus();
    fireEvent.click(radio);
    expect(radio).toBeChecked();
    expect(radio).toBeEnabled();
    expect(document.activeElement).toBe(radio);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved: Fully automatic.');
    expect(row().login_mode).toBe('auto');
    expect(document.activeElement).toBe(radio);
  });

  it('a second choice made while the first saves wins (R2-A3, R2-C5)', async () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    fake.configure({ latencyMs: 60 });
    fireEvent.click(screen.getByRole('radio', { name: 'Fill my login, I tap Login' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Fully automatic' }));
    expect(screen.getByRole('radio', { name: 'Fully automatic' })).toBeChecked();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved: Fully automatic.'));
    expect(row().login_mode).toBe('auto');
    // Back to typing before the save returns: typing is what is saved, not the step in between.
    fireEvent.click(screen.getByRole('radio', { name: 'Fill my login, I tap Login' }));
    fireEvent.click(screen.getByRole('radio', { name: 'I type the login' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved: I type the login.'));
    expect(row().login_mode).toBe('user_types');
    expect(screen.getByRole('radio', { name: 'I type the login' })).toBeChecked();
  });

  it('a queued choice whose save fails: the card shows and says what the database holds (R3-C1)', async () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    fake.configure({ latencyMs: 30 });
    // The second update of provider_logins fails as if offline.
    let updates = 0;
    const from = fake.from.bind(fake);
    (fake as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const b = from(t as never) as unknown as { update: (...a: unknown[]) => unknown };
      if (t === 'provider_logins') {
        const update = b.update.bind(b);
        b.update = (...a: unknown[]) => {
          if (++updates === 2) edit((st) => (st.offline = true));
          return update(...a);
        };
      }
      return b;
    };
    fireEvent.click(screen.getByRole('radio', { name: 'Fill my login, I tap Login' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Fully automatic' }));
    expect((await screen.findByRole('alert')).textContent).toBe(t('accounts.error.network'));
    edit((st) => (st.offline = false));
    expect(row().login_mode).toBe('autofill');
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('Saved: Fill my login, I tap Login.');
    // And typing can be chosen again (it is no longer the saved value).
    fireEvent.click(screen.getByRole('radio', { name: 'I type the login' }));
    await waitFor(() => expect(row().login_mode).toBe('user_types'));
  });

  it('the sheet names the login once and the group by the visible title (R2-A7, D1-A6)', () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    expect(screen.getByRole('dialog', { name: 'How the app logs in to HDFC Bank, Savings' })).toBeInTheDocument();
    const group = screen.getByRole('radiogroup', { name: 'How the app logs in' });
    expect(group).toHaveAttribute('aria-labelledby');
    expect(group).not.toHaveAttribute('aria-label');
  });

  it("HDFC's warning describes the group (D1-A3)", () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(/HDFC has asked for a password reset/);
  });

  it('Done and Escape give focus back to Change (D1-A1)', async () => {
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} />);
    const change = screen.getByRole('button', { name: 'Change how the app logs in to HDFC Bank, Savings' });
    fireEvent.click(change);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(change).toHaveFocus();
    fireEvent.click(change);
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Fill my login, I tap Login' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(change).toHaveFocus();
  });

  it('a save that fails after the sheet is closed is said on the card, and the card states what the database holds (D1-C1, D1-A2)', async () => {
    edit((st) => ((st.provider_logins ?? []).find((l) => l.id === loginId)!.login_mode = 'autofill'));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} />);
    fireEvent.click(screen.getByRole('button', { name: /^Change how the app logs in to / }));
    // Let the cap reads of mount and open land first: a read made offline is a cap the app cannot vouch for.
    await new Promise((r) => setTimeout(r, 20));
    edit((st) => (st.offline = true));
    fake.configure({ latencyMs: 30 });
    fireEvent.click(screen.getByRole('radio', { name: 'I type the login' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // While it saves, and after it fails, the card says what the next run uses: the saved mode.
    expect(screen.getByTestId(`login-mode-line-${loginId}`)).toHaveTextContent('Logs in: Fill my login, I tap Login');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t('accounts.error.network'));
    expect(screen.getByTestId(`login-mode-line-${loginId}`)).toHaveTextContent('Logs in: Fill my login, I tap Login');
    edit((st) => (st.offline = false));
    expect(row().login_mode).toBe('autofill');
  });

  it('a save that ends after the sheet is closed is announced on the card, and not again on reopen (D1-A2, D1-A8)', async () => {
    edit((st) => ((st.provider_logins ?? []).find((l) => l.id === loginId)!.login_mode = 'autofill'));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} />);
    const change = screen.getByRole('button', { name: /^Change how the app logs in to / });
    fireEvent.click(change);
    fake.configure({ latencyMs: 30 });
    fireEvent.click(screen.getByRole('radio', { name: 'Fully automatic' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved: Fully automatic.'));
    expect(screen.getByTestId(`login-mode-line-${loginId}`)).toHaveTextContent('Logs in: Fully automatic');
    fireEvent.click(change);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('an error from an earlier visit is not shown again on reopen (D2-C3, D2-A3)', async () => {
    edit((st) => ((st.provider_logins ?? []).find((l) => l.id === loginId)!.login_mode = 'autofill'));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} />);
    const change = screen.getByRole('button', { name: /^Change how the app logs in to / });
    fireEvent.click(change);
    await new Promise((r) => setTimeout(r, 20));
    edit((st) => (st.offline = true));
    fireEvent.click(screen.getByRole('radio', { name: 'I type the login' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // On the card, the error is tied to Change, where focus went back.
    const alert = screen.getByRole('alert');
    expect(change).toHaveAttribute('aria-describedby', alert.id);
    edit((st) => (st.offline = false));
    fireEvent.click(change);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the Paused chip is inline, not a block inside the line (D1-A7)', async () => {
    edit((st) => Object.assign((st.provider_logins ?? []).find((l) => l.id === loginId)!, {
      login_mode: 'autofill', login_mode_cap: 'user_types', login_cap_reason: 'security_prompt',
      login_cap_set_at: new Date(NOW - DAY).toISOString(), login_cap_blocked_until: new Date(NOW + 6 * DAY).toISOString(),
    }));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const line = screen.getByTestId(`login-mode-line-${loginId}`);
    await waitFor(() => expect(line).toHaveTextContent('Paused'));
    expect(line.querySelector('div')).toBeNull();
  });

  it('the sheet opens with focus on the checked option, not the first one', () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} />);
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).toHaveFocus();
  });

  it('the whole option card is the tap target', () => {
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} />);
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

  it('after choosing typing under a cap, the earlier choice reads as available and the higher one does not (R4-A1)', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    await screen.findByTestId(`login-mode-cap-${loginId}`);
    fireEvent.click(screen.getByRole('radio', { name: 'I type the login' }));
    await waitFor(() => expect(row().login_mode).toBe('user_types'));
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('radio', { name: 'Fully automatic' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('the same refusal twice is a new node in the live region, so it is read again (R4-A3)', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} now={() => NOW} />);
    await screen.findByTestId(`login-mode-cap-${loginId}`);
    const auto = screen.getByRole('radio', { name: 'Fully automatic' });
    fireEvent.click(auto);
    const first = screen.getByRole('status').firstElementChild;
    fireEvent.click(auto);
    const second = screen.getByRole('status').firstElementChild;
    expect(second).toHaveTextContent('Fully automatic is paused. Your choice is unchanged.');
    expect(second).not.toBe(first);
  });

  it('a raise the store accepts but that leaves a cap on the re-read does not say filling is allowed (R3-C5)', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const raiseButton = await screen.findByRole('button', { name: 'Allow filling my login again for HDFC Bank, Savings' });
    // The bank prompts again while the raise is saved: the next read sees a new cap.
    const store = appPolicyStore(db());
    const set = store.setLoginPolicy.bind(store);
    vi.spyOn(store, 'setLoginPolicy').mockImplementationOnce(async (p) => {
      await set(p);
      cap(NOW - 60_000, NOW + 7 * DAY);
    });
    fireEvent.click(raiseButton);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Checked. Filling your login is still paused.'));
    expect(screen.getByRole('status')).not.toHaveTextContent('allowed again');
    vi.restoreAllMocks();
  });

  it('a Check again that ends after the person moved to a radio in the same card leaves focus there (R5-A1)', async () => {
    edit((st) => (st.offline = true));
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const again = await screen.findByRole('button', { name: 'Check again for HDFC Bank, Savings' });
    edit((st) => (st.offline = false));
    fake.configure({ latencyMs: 30 });
    again.focus();
    fireEvent.click(again);
    const typing = screen.getByRole('radio', { name: 'I type the login' });
    typing.focus();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Checked. Filling your login is not paused.'));
    expect(document.activeElement).toBe(typing);
  });

  it('a Check again that ends after the person moved on does not pull focus back (R4-A2)', async () => {
    edit((st) => (st.offline = true));
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const again = await screen.findByRole('button', { name: 'Check again for HDFC Bank, Savings' });
    edit((st) => (st.offline = false));
    fake.configure({ latencyMs: 30 });
    again.focus();
    fireEvent.click(again);
    // The sheet is modal, so "moved on" is another control in the sheet.
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Checked. Filling your login is not paused.'));
    expect(document.activeElement).toBe(done);
  });

  it('the card says the switch and when filling can be allowed again; the sheet says the saved choice (D1-B1, D1-B4)', async () => {
    cap(NOW - DAY, NOW + 6 * DAY);
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const card = screen.getByTestId(`login-mode-${loginId}`);
    await waitFor(() => expect(card).toHaveTextContent('Switched to "I type the login" after a security prompt on 19 Dec 2026. You can allow filling again from 26 Dec 2026.'));
    fireEvent.click(screen.getByRole('button', { name: /^Change how the app logs in to / }));
    expect(screen.getByTestId(`login-mode-cap-${loginId}`)).toHaveTextContent('Your saved choice is "Fill my login, I tap Login". The app goes back to it once you allow filling your login again.');
    // Read with the checked option it explains (D2-A1).
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(/Your saved choice is/);
  });

  it('after the cool-off the card says filling can be allowed now (D1-B3)', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    await waitFor(() => expect(screen.getByTestId(`login-mode-${loginId}`)).toHaveTextContent('Switched to "I type the login" after a security prompt on 12 Dec 2026. You can allow filling again now. Tap Change.'));
  });

  it('a capped login already at typing says filling is paused, not switched, with its date (D1-B4)', async () => {
    cap(NOW - DAY, NOW + 6 * DAY);
    edit((st) => ((st.provider_logins ?? []).find((l) => l.id === loginId)!.login_mode = 'user_types'));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} now={() => NOW} />);
    const card = screen.getByTestId(`login-mode-${loginId}`);
    await waitFor(() => expect(card).toHaveTextContent('Filling is paused after a security prompt on 19 Dec 2026. You can allow filling again from 26 Dec 2026.'));
    expect(card).not.toHaveTextContent('Switched');
    fireEvent.click(screen.getByRole('button', { name: /^Change how the app logs in to / }));
    const notice = screen.getByTestId(`login-mode-cap-${loginId}`);
    expect(notice).not.toHaveTextContent('Your saved choice');
    // The sheet words it as kept, as the card does (D2-B2).
    expect(notice).toHaveTextContent('Filling is paused for this login after the site showed a security prompt on 19 Dec 2026.');
    expect(notice).not.toHaveTextContent('is back to');
  });

  it('a login at typing with a cap the app could not vouch for: the sheet says paused, not "back to" (D3-B2)', async () => {
    edit((st) => {
      const l = (st.provider_logins ?? []).find((x) => x.id === loginId)!;
      l.login_mode = 'user_types';
      st.offline = true;
    });
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="user_types" provider={hdfc} now={() => NOW} />);
    fireEvent.click(screen.getByRole('button', { name: /^Change how the app logs in to / }));
    const notice = await screen.findByTestId(`login-mode-cap-${loginId}`);
    expect(notice).toHaveTextContent('Filling is paused for this login for now.');
    expect(notice).not.toHaveTextContent('is back to');
    edit((st) => (st.offline = false));
  });

  it('a cap the engine writes while the card is shown changes the line at once (D1-C2)', async () => {
    edit((st) => ((st.provider_logins ?? []).find((l) => l.id === loginId)!.login_mode = 'auto'));
    render(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="auto" provider={hdfc} now={() => Date.now()} />);
    const line = screen.getByTestId(`login-mode-line-${loginId}`);
    expect(line).toHaveTextContent('Logs in: Fully automatic');
    await appPolicyStore(db()).setLoginPolicy(capAfterSecurityPrompt(loginId, Date.now()));
    await waitFor(() => expect(line).toHaveTextContent('Logs in: I type the login Paused'));
  });

  it('pauses the faster options and names the day the cool-off ends', async () => {
    cap(NOW - DAY, NOW + 6 * DAY);
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const notice = await screen.findByTestId(`login-mode-cap-${loginId}`);
    expect(notice).toHaveTextContent('The site showed a security prompt on 19 Dec 2026');
    expect(notice).toHaveTextContent('You can allow filling your login again from 26 Dec 2026.');
    expect(screen.queryByRole('button', { name: /Allow filling my login again/ })).toBeNull();
    // The choice made before the cap is paused but still choosable, so it does not read as unavailable
    // (R4-A1); no option is disabled, which would take the group out of the Tab order (R2-A2).
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).not.toBeDisabled();
    // Each paused option says so where it is, and the group points to the notice.
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).toHaveAccessibleDescription(/^Paused\./);
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(/security prompt on 19 Dec 2026/);
    expect(screen.getByRole('radio', { name: 'Fully automatic' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('radio', { name: 'I type the login' })).not.toHaveAttribute('aria-disabled');
    // A paused option saves nothing when chosen, and says so (R3-A6); typing still saves.
    fireEvent.click(screen.getByRole('radio', { name: 'Fully automatic' }));
    expect(screen.getByRole('status')).toHaveTextContent('Fully automatic is paused. Your choice is unchanged.');
    await new Promise((r) => setTimeout(r, 20));
    expect(row().login_mode).toBe('autofill');
    expect(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'I type the login' }));
    await waitFor(() => expect(row().login_mode).toBe('user_types'));
    // Reading the options with the arrow keys and going back is no raise: the earlier choice can be
    // chosen again (the cap still applies in the engine) (R3-A4).
    fireEvent.click(screen.getByRole('radio', { name: 'Fill my login, I tap Login' }));
    await waitFor(() => expect(row().login_mode).toBe('autofill'));
    expect(row().login_mode_cap).toBe('user_types');
  });

  it('Check again that finds a real cap still in its cool-off says so and keeps focus in the notice (R3-C6, R3-A1)', async () => {
    cap(NOW - DAY, NOW + 6 * DAY);
    edit((st) => (st.offline = true));
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const again = await screen.findByRole('button', { name: 'Check again for HDFC Bank, Savings' });
    edit((st) => (st.offline = false));
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Checked. Filling your login is still paused.'));
    expect(screen.getByTestId(`login-mode-cap-${loginId}`)).toHaveTextContent('You can allow filling your login again from 26 Dec 2026.');
    expect(document.activeElement).toBe(screen.getByTestId(`login-mode-cap-${loginId}`));
  });

  it('two taps on Check again run one check: no false "could not check" (R3-C3)', async () => {
    edit((st) => (st.offline = true));
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const again = await screen.findByRole('button', { name: 'Check again for HDFC Bank, Savings' });
    edit((st) => (st.offline = false));
    fireEvent.click(again);
    fireEvent.click(again);
    await waitFor(() => expect(screen.queryByTestId(`login-mode-cap-${loginId}`)).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Checked. Filling your login is not paused.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('once the cool-off is over, the raise button lifts the cap, says so, and puts focus on the choice', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const raise = await screen.findByRole('button', { name: 'Allow filling my login again for HDFC Bank, Savings' });
    raise.focus();
    fireEvent.click(raise);
    // Under jsdom the update after the awaited read renders before the next line runs, so this
    // assertion does not tell focus-after-commit from focus-after-await (falsifier run, R2-C2).
    await waitFor(() => expect(screen.queryByTestId(`login-mode-cap-${loginId}`)).toBeNull());
    expect(row().login_mode_cap).toBeNull();
    const chosen = screen.getByRole('radio', { name: 'Fill my login, I tap Login' });
    expect(chosen).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Fully automatic' })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent('Filling your login is allowed again. The app will use: Fill my login, I tap Login.');
    await waitFor(() => expect(document.activeElement).toBe(chosen));
  });

  it('a raise refused while the database cannot be reached shows no made-up date and says the check failed (R2-C1)', async () => {
    cap(NOW - 8 * DAY, NOW - DAY);
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const raise = await screen.findByRole('button', { name: 'Allow filling my login again for HDFC Bank, Savings' });
    edit((st) => (st.offline = true));
    fireEvent.click(raise);
    expect((await screen.findByRole('alert')).textContent).toBe(t('accounts.loginMode.checkFailed'));
    expect(screen.getByTestId(`login-mode-cap-${loginId}`)).not.toHaveTextContent(/from \d/);
  });

  it('a cap the app could not read shows no made-up cool-off date, only Check again', async () => {
    edit((st) => (st.offline = true));
    renderOpen(<LoginModeControl db={db()} loginId={loginId} loginName="HDFC Bank, Savings" mode="autofill" provider={hdfc} now={() => NOW} />);
    const notice = await screen.findByTestId(`login-mode-cap-${loginId}`);
    expect(notice).toHaveTextContent("the app could not check this login's setting");
    expect(notice).not.toHaveTextContent(/from \d/);
    expect(screen.getByRole('button', { name: 'Check again for HDFC Bank, Savings' })).toBeInTheDocument();
    const again = screen.getByRole('button', { name: 'Check again for HDFC Bank, Savings' });
    // Still offline: the check failed, and it says so (not "Checked.").
    fireEvent.click(again);
    expect((await screen.findByRole('alert')).textContent).toBe(t('accounts.loginMode.checkFailed'));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    edit((st) => (st.offline = false));
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(screen.queryByTestId(`login-mode-cap-${loginId}`)).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Checked. Filling your login is not paused.');
    // The button went away with the notice: focus moves to the checked choice, not to the page.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Fill my login, I tap Login' })));
  });
});

vi.setConfig({ testTimeout: 20_000 });
