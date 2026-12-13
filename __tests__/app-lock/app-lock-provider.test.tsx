/**
 * The app lock over the app: it starts locked when on (or when the setting
 * cannot be read), stays locked on every authenticator answer but a clean
 * success, falls back to the account password, sets FLAG_SECURE in the
 * Android app, hides balances when it locks, and never touches the vault.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppLockProvider, useAppLock } from '@/components/app-lock/app-lock-provider';
import { BalanceVisibilityProvider, useBalanceVisibility } from '@/components/balance-visibility';
import type { AppLockAuthenticator, AuthResult } from '@/lib/app-lock/authenticator';
import { APP_LOCK_STORAGE_KEY } from '@/lib/app-lock/settings';

const USER = '11111111-1111-4111-8111-111111111111';

function memStorage(initial?: Record<string, string>): Storage {
  const m = new Map(Object.entries(initial ?? {}));
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

function fakeAuth(answer: () => Promise<AuthResult>, available = true) {
  const auth: AppLockAuthenticator & { authenticate: ReturnType<typeof vi.fn>; setSecureWindow: ReturnType<typeof vi.fn> } = {
    isAvailable: vi.fn(async () => (available ? { available: true as const } : { available: false as const, reason: 'NO_SCREEN_LOCK' as const })),
    authenticate: vi.fn(answer),
    setSecureWindow: vi.fn(async () => true),
  };
  return auth;
}

function Probe() {
  const { balancesVisible, showBalances } = useBalanceVisibility();
  const lock = useAppLock();
  return (
    <div>
      <p data-testid="amount">{balancesVisible ? 'shown' : 'hidden'}</p>
      <p data-testid="status">{lock.status}</p>
      <button onClick={() => void lock.setLockOn(!lock.active).then((r) => (document.title = r))}>toggle</button>
      <button onClick={() => void showBalances()}>show</button>
    </div>
  );
}

const ON = JSON.stringify({ enabled: true, timeoutMs: 300_000, desktop: true });

function renderLock(opts: { auth: AppLockAuthenticator; storage: Storage; native?: boolean; verify?: (pw: string) => Promise<boolean>; now?: () => number }) {
  return render(
    <BalanceVisibilityProvider check={async () => ({ ok: true })}>
      <AppLockProvider userId={USER} onSignOut={async () => {}} verifyPassword={opts.verify} authenticator={opts.auth} storage={opts.storage} native={opts.native ?? false} now={opts.now}>
        <Probe />
      </AppLockProvider>
    </BalanceVisibilityProvider>,
  );
}

const lockScreen = () => screen.queryByTestId('app-lock-screen');

beforeEach(() => {
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.title = '';
});

describe('AppLockProvider', () => {
  it('does nothing when off (the default)', async () => {
    const auth = fakeAuth(async () => ({ ok: true }));
    renderLock({ auth, storage: memStorage() });
    expect(lockScreen()).toBeNull();
    await act(async () => {});
    expect(auth.authenticate).not.toHaveBeenCalled();
  });

  it('starts locked when on, prompts by itself, and opens on a passed prompt', async () => {
    const auth = fakeAuth(async () => ({ ok: true }));
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }) });
    expect(lockScreen()).not.toBeNull();
    await waitFor(() => expect(lockScreen()).toBeNull());
    expect(auth.authenticate).toHaveBeenCalledTimes(1);
  });

  it('starts locked when the stored setting cannot be read', async () => {
    const auth = fakeAuth(async () => ({ ok: false, reason: 'CANCELLED' }));
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: '{not json' }) });
    expect(lockScreen()).not.toBeNull();
    await act(async () => {});
    expect(lockScreen()).not.toBeNull();
  });

  it.each<[string, () => Promise<AuthResult>]>([
    ['a cancel', async () => ({ ok: false, reason: 'CANCELLED' })],
    ['a lockout', async () => ({ ok: false, reason: 'LOCKOUT' })],
    ['an error', async () => ({ ok: false, reason: 'ERROR' })],
    ['a throw', async () => Promise.reject(new Error('boom'))],
    ['ok as a string', async () => ({ ok: 'true' }) as unknown as AuthResult],
    ['an empty answer', async () => undefined as unknown as AuthResult],
    ['a null answer', async () => null as unknown as AuthResult],
  ])('stays locked on %s, and Unlock retries', async (_name, answer) => {
    const auth = fakeAuth(answer);
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }) });
    await waitFor(() => expect(auth.authenticate).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(lockScreen()).not.toBeNull();
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
    const unlock = screen.queryByRole('button', { name: 'Unlock' });
    if (unlock) {
      fireEvent.click(unlock);
      await waitFor(() => expect(auth.authenticate).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(lockScreen()).not.toBeNull();
    }
  });

  it('asks for the account password when the screen lock is gone, and a wrong one keeps it locked', async () => {
    const auth = fakeAuth(async () => ({ ok: false, reason: 'NO_SCREEN_LOCK' }), false);
    const verify = vi.fn(async (pw: string) => pw === 'right-password');
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }), verify });
    const box = await screen.findByLabelText('Sign-in password');
    fireEvent.change(box, { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open the app' }));
    await screen.findByText('That password is not right.');
    expect(lockScreen()).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Sign-in password'), { target: { value: 'right-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open the app' }));
    // The password opens the app and offers to turn the lock off.
    await screen.findByRole('button', { name: 'Turn off app lock' });
    expect(screen.getByTestId('status')).toHaveTextContent(/^unlocked$/);
  });

  it('says it could not check, and stays locked, when the password check throws', async () => {
    const auth = fakeAuth(async () => ({ ok: false, reason: 'NO_SCREEN_LOCK' }), false);
    const verify = vi.fn(async () => {
      throw new Error('offline');
    });
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }), verify });
    fireEvent.change(await screen.findByLabelText('Sign-in password'), { target: { value: 'right-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open the app' }));
    await screen.findByText('We could not check the password. Check your connection and try again.');
    expect(lockScreen()).not.toBeNull();
    expect(screen.queryByText('That password is not right.')).toBeNull();
  });

  it('counts a hide during the account password check', async () => {
    let clock = 2_000_000;
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    const auth = fakeAuth(async () => ({ ok: false, reason: 'NO_SCREEN_LOCK' }), false);
    let settle: (v: boolean) => void = () => undefined;
    const verify = vi.fn(() => new Promise<boolean>((r) => (settle = r)));
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }), verify, now: () => clock });
    fireEvent.change(await screen.findByLabelText('Sign-in password'), { target: { value: 'right-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open the app' }));
    await waitFor(() => expect(verify).toHaveBeenCalled());
    await act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => settle(true));
    clock += 300_000;
    await act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByTestId('status')).toHaveTextContent(/^locked$/);
  });

  it('locks after the timeout on the wall clock, measured from the hide', async () => {
    let clock = 1_000_000;
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    const auth = fakeAuth(async () => ({ ok: true }));
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }), now: () => clock });
    await waitFor(() => expect(lockScreen()).toBeNull());
    auth.authenticate.mockImplementation(async () => ({ ok: false, reason: 'CANCELLED' }));
    const flip = (h: boolean) => act(() => {
      hidden = h;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flip(true);
    // Hidden: the app is covered so no balance shows in the switcher.
    expect(screen.queryByTestId('app-lock-cover')).not.toBeNull();
    clock += 299_000;
    await flip(false);
    expect(lockScreen()).toBeNull();
    await flip(true);
    clock += 300_000;
    await flip(false);
    expect(lockScreen()).not.toBeNull();
  });

  it('hides balances when it locks', async () => {
    let hidden = false;
    let clock = 0;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    const auth = fakeAuth(async () => ({ ok: true }));
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: JSON.stringify({ enabled: true, timeoutMs: 0, desktop: true }) }), now: () => clock });
    await waitFor(() => expect(lockScreen()).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'show' }));
    await waitFor(() => expect(screen.getByTestId('amount')).toHaveTextContent(/^shown$/));
    auth.authenticate.mockImplementation(async () => ({ ok: false, reason: 'CANCELLED' }));
    await act(async () => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      clock += 1;
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(lockScreen()).not.toBeNull();
    expect(screen.getByTestId('amount')).toHaveTextContent(/^hidden$/);
  });

  it('in the Android app, sets FLAG_SECURE before saving the lock on, and clears it when off', async () => {
    const storage = memStorage();
    const auth = fakeAuth(async () => ({ ok: true }));
    renderLock({ auth, storage, native: true });
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    await waitFor(() => expect(document.title).toBe('ok'));
    expect(auth.setSecureWindow).toHaveBeenLastCalledWith(true);
    expect(JSON.parse(storage.getItem(APP_LOCK_STORAGE_KEY) as string).enabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    await waitFor(() => expect(auth.setSecureWindow).toHaveBeenLastCalledWith(false));
    expect(JSON.parse(storage.getItem(APP_LOCK_STORAGE_KEY) as string).enabled).toBe(false);
  });

  it('turns the lock on only after a passed prompt, and never when FLAG_SECURE cannot be set', async () => {
    const storage = memStorage();
    const auth = fakeAuth(async () => ({ ok: false, reason: 'CANCELLED' }));
    renderLock({ auth, storage, native: true });
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    await waitFor(() => expect(document.title).toBe('CANCELLED'));
    expect(storage.getItem(APP_LOCK_STORAGE_KEY)).toBeNull();
    auth.authenticate.mockImplementation(async () => ({ ok: true }));
    auth.setSecureWindow.mockImplementation(async () => false);
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    await waitFor(() => expect(document.title).toBe('SAVE_FAILED'));
    expect(storage.getItem(APP_LOCK_STORAGE_KEY)).toBeNull();
  });
  it('counts a hide during a Settings prompt, so the timeout still applies on return', async () => {
    let clock = 1_000_000;
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    const auth = fakeAuth(async () => ({ ok: true }));
    renderLock({ auth, storage: memStorage({ [APP_LOCK_STORAGE_KEY]: ON }), now: () => clock });
    await waitFor(() => expect(lockScreen()).toBeNull());
    let settle: (r: AuthResult) => void = () => undefined;
    auth.authenticate.mockImplementation(() => new Promise<AuthResult>((r) => (settle = r)));
    // Turning the lock off opens a prompt while unlocked. The app goes to the background meanwhile.
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    await waitFor(() => expect(auth.authenticate).toHaveBeenCalledTimes(2));
    await act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => settle({ ok: false, reason: 'CANCELLED' }));
    expect(screen.queryByTestId('app-lock-cover')).not.toBeNull();
    clock += 300_000;
    auth.authenticate.mockImplementation(async () => ({ ok: false, reason: 'CANCELLED' }));
    await act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(lockScreen()).not.toBeNull();
  });

  it('starts locked when the browser blocks storage', async () => {
    const auth = fakeAuth(async () => ({ ok: false, reason: 'CANCELLED' }));
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(
      <BalanceVisibilityProvider check={async () => ({ ok: true })}>
        <AppLockProvider userId={USER} onSignOut={async () => {}} authenticator={auth} native={false}>
          <Probe />
        </AppLockProvider>
      </BalanceVisibilityProvider>,
    );
    expect(lockScreen()).not.toBeNull();
    await act(async () => {});
    expect(lockScreen()).not.toBeNull();
  });
});
