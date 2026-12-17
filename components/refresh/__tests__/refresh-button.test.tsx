import { vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRefreshStore } from '@/lib/refresh';
import { exampleLogin } from '@/lib/refresh/testing/scenario';
import { pump, testDeps } from '@/lib/refresh-ui/testing/test-deps';
import { loadLoginTargets, lockedVault, productionRefreshDeps, uuidV4 } from '@/lib/refresh-ui/production-deps';
import { SupabaseResultSink } from '@/lib/refresh-ui/supabase-sink';
import { FAKE_MEMBER_ID, FAKE_USER_ID, fakeSupabase } from '@/lib/refresh-ui/testing/fake-supabase';
import '@/lib/i18n';
import { isRefreshBusy, resetRefreshActivity } from '@/lib/app-lock/refresh-activity';
import { RefreshButton } from '../refresh-button';

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('RefreshButton', () => {
  it('opens the web panel when there is no bank host', async () => {
    const deps = testDeps({ web: true });
    render(<RefreshButton deps={deps} onAddByHand={() => undefined} />);
    await flush();
    const btn = screen.getByRole('button', { name: 'Refresh balances' });
    expect(btn).toHaveAttribute('data-badge', 'idle');
    await act(async () => {
      fireEvent.click(btn);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText('Refresh runs in the Android app')).toBeInTheDocument();
  });

  it('shows running, needs-you and partly-failed states', async () => {
    const store = new MemoryRefreshStore();
    // Two logins: the pause between banks shows "running", each OTP wait shows "needs you".
    const logins = [exampleLogin('login-1'), exampleLogin('login-2', { label: 'Example - Second' })];
    const deps = testDeps({ store, logins, scenario: { captcha: false } });
    const { unmount } = render(<RefreshButton deps={deps} onAddByHand={() => undefined} />);
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh balances' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    // Refresh balances starts at once: no Start tap.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const header = () => document.querySelector('[data-badge]') as HTMLElement;
    const seen = new Set<string>();
    const names = new Set<string>();
    const watch = () => {
      seen.add(header().dataset.badge ?? '');
      names.add(header().getAttribute('aria-label') ?? '');
    };
    watch();
    await pump(deps.clock, () => header().dataset.badge === 'needs_you', watch);
    expect(header()).toHaveAccessibleName('Refresh needs you');
    await pump(deps.clock, () => header().dataset.badge === 'partial', watch);
    expect(seen).toContain('running');
    expect(names).toContain('Refresh running');
    expect(header()).toHaveAccessibleName('Last refresh partly failed');
    unmount();

    // A fresh page load reads the partial run from the store for the badge.
    const again = testDeps({ store, logins, clock: deps.clock });
    render(<RefreshButton deps={again} onAddByHand={() => undefined} />);
    await flush();
    expect(screen.getByRole('button', { name: 'Last refresh partly failed' })).toBeInTheDocument();
  }, 20_000);

  it('keeps the screen on after Hide, while the run goes on, and turns it off when it ends', async () => {
    const deps = testDeps({ scenario: { captcha: false } });
    render(<RefreshButton deps={deps} onAddByHand={() => undefined} />);
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh balances' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    // Refresh balances starts at once: no Start tap.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const header = () => document.querySelector('[data-badge]') as HTMLElement;
    await pump(deps.clock, () => header().dataset.badge === 'needs_you');
    expect(deps.screenCalls).toEqual([true]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hide the page. The refresh keeps going.' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByRole('button', { name: 'Hide the page. The refresh keeps going.' })).not.toBeInTheDocument();
    expect(deps.screenCalls).toEqual([true]);
    await pump(deps.clock, () => header().dataset.badge === 'partial');
    expect(deps.screenCalls).toEqual([true, false]);
  }, 20_000);

  it('tells the app lock a refresh is busy while it runs, and idle once it ends', async () => {
    resetRefreshActivity();
    const deps = testDeps({ scenario: { captcha: false } });
    const { unmount } = render(<RefreshButton deps={deps} onAddByHand={() => undefined} />);
    await flush();
    expect(isRefreshBusy()).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh balances' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    // Refresh balances starts at once: no Start tap.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const header = () => document.querySelector('[data-badge]') as HTMLElement;
    await pump(deps.clock, () => header().dataset.badge === 'needs_you');
    // An OTP wait: the lock must not cover it.
    expect(isRefreshBusy()).toBe(true);
    await pump(deps.clock, () => header().dataset.badge === 'partial');
    expect(isRefreshBusy()).toBe(false);
    unmount();
    expect(isRefreshBusy()).toBe(false);
  }, 20_000);
});

describe('production deps', () => {
  it('maps the caller own logins to targets, drops other members and unported providers, and selects no secret', async () => {
    const sb = fakeSupabase();
    const row = (id: string, provider: string, member: string, sort: number) => ({
      id,
      user_id: FAKE_USER_ID,
      member_id: member,
      provider,
      label: `${provider} login`,
      login_mode: 'user_types',
      sort_order: sort,
      created_at: '2026-12-01T00:00:00.000Z',
    });
    sb.tables.provider_logins.push(
      row('l1', 'pnb', FAKE_MEMBER_ID, 1),
      row('l0', 'hdfc', FAKE_MEMBER_ID, 0),
      row('l2', 'pnb', 'eeeeeeee-0000-4000-8000-0000000000ee', 2),
      row('l3', 'zerodha', FAKE_MEMBER_ID, 3),
    );
    const targets = await loadLoginTargets(sb.client, FAKE_USER_ID, FAKE_MEMBER_ID);
    expect(targets).toEqual([
      { id: 'l0', provider: 'hdfc', label: 'hdfc login', loginMode: 'user_types', memberId: FAKE_MEMBER_ID },
      { id: 'l1', provider: 'pnb', label: 'pnb login', loginMode: 'user_types', memberId: FAKE_MEMBER_ID },
    ]);
    // With no member of its own (no family yet), nothing is refreshed.
    expect(await loadLoginTargets(sb.client, FAKE_USER_ID, null)).toEqual([]);
  });

  it('has no platform on the web, a locked vault and the Supabase sink', async () => {
    const deps = productionRefreshDeps({ client: fakeSupabase().client, userId: FAKE_USER_ID });
    expect(deps.platform).toBeNull();
    expect(await lockedVault()).toBeNull();
    expect(deps.sink).toBeInstanceOf(SupabaseResultSink);
    expect(deps.refreshLogs).toBeNull();
  });

  it('makes v4 uuids even without crypto.randomUUID', () => {
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(uuidV4()).toMatch(re);
    const original = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      expect(uuidV4()).toMatch(re);
    } finally {
      Object.defineProperty(globalThis.crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});
