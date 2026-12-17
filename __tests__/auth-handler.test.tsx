import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const replace = vi.fn();
const router = { replace, push: vi.fn() };
let pathname = '/';
// Next's router object is stable across renders, so the mock is too.
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => pathname,
}));

const getUser = vi.fn();
const probeBackend = vi.fn();
let configured = true;
let native = false;
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native } }));
vi.mock('@/lib/db/browser-client', () => ({
  BACKEND_KIND: 'supabase',
  createBrowserDb: () =>
    configured
      ? {
          auth: {
            getUser,
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
          },
        }
      : null,
  probeBackend: (...args: unknown[]) => probeBackend(...args),
}));

async function renderHandler() {
  vi.resetModules();
  const { AuthHandler } = await import('@/components/auth-handler');
  return render(
    <AuthHandler>
      <p>protected content</p>
    </AuthHandler>,
  );
}

describe('AuthHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pathname = '/';
    configured = true;
    native = false;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the unavailable note when the session check fails and Supabase is unreachable', async () => {
    getUser.mockRejectedValue(new TypeError('Failed to fetch'));
    probeBackend.mockResolvedValue(false);
    await renderHandler();
    expect(await screen.findByText('We cannot reach the database')).toBeInTheDocument();
    expect(screen.queryByText('protected content')).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it('goes to the page a full load in the app asked for, without checking the server', async () => {
    // The offline sign out inside the Android app loads / and keeps /auth/login (lib/native/full-load.ts).
    native = true;
    window.sessionStorage.setItem('pf-full-load-target', '/auth/login');
    getUser.mockRejectedValue(new TypeError('Failed to fetch'));
    probeBackend.mockResolvedValue(false);
    await renderHandler();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/login'));
    expect(getUser).not.toHaveBeenCalled();
    expect(probeBackend).not.toHaveBeenCalled();
    expect(screen.queryByText('protected content')).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('pf-full-load-target')).toBeNull();
  });

  it('sends a signed-out visitor to sign in when Supabase is reachable', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'Auth session missing!' } });
    probeBackend.mockResolvedValue(true);
    await renderHandler();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/login'));
    expect(screen.queryByText('protected content')).not.toBeInTheDocument();
  });

  it('keeps a shared day link opened while signed out, but only its checked date', async () => {
    window.history.replaceState(null, '', '/day-wise?date=2026-12-12&amount=500');
    pathname = '/day-wise';
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'Auth session missing!' } });
    probeBackend.mockResolvedValue(true);
    await renderHandler();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/login'));
    const stored = window.sessionStorage.getItem('pf-link-target') ?? '';
    expect(stored).toContain('2026-12-12');
    expect(stored).not.toContain('amount');
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('prerenders a protected page as the loading screen, not the not-set-up note', async () => {
    // The static export prerenders without a window, so there is no client yet.
    configured = false;
    vi.resetModules();
    const { renderToString } = await import('react-dom/server');
    const { AuthHandler } = await import('@/components/auth-handler');
    const html = renderToString(
      <AuthHandler>
        <p>protected content</p>
      </AuthHandler>,
    );
    expect(html).toContain('role="status"');
    expect(html).not.toContain('not set up');
    expect(html).not.toContain('protected content');
  });

  it('follows a sign out in another tab that removed the stored session', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u-1', email: 'a@example.com' } }, error: null });
    pathname = '/';
    replace.mockClear();
    await renderHandler();
    expect(await screen.findByText('protected content')).toBeInTheDocument();
    // A token refresh or another key in another tab changes nothing here.
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'pf-auth', newValue: '{"refreshed":true}' }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'finance-tracker-theme', newValue: null }));
    });
    expect(screen.getByText('protected content')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'pf-auth', newValue: null }));
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/login'));
    expect(screen.queryByText('protected content')).not.toBeInTheDocument();
  });

  it('follows another tab clearing all storage', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u-1', email: 'a@example.com' } }, error: null });
    pathname = '/';
    replace.mockClear();
    await renderHandler();
    expect(await screen.findByText('protected content')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/login'));
  });

  it('renders a protected page only after Supabase confirms the user', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u-1', email: 'a@example.com' } }, error: null });
    await renderHandler();
    expect(await screen.findByText('protected content')).toBeInTheDocument();
    expect(probeBackend).not.toHaveBeenCalled();
  });

  it('lets the sign-in page render without a session', async () => {
    pathname = '/auth/login';
    await renderHandler();
    expect(screen.getByText('protected content')).toBeInTheDocument();
    expect(getUser).not.toHaveBeenCalled();
  });

  it('says so when the build has no Supabase settings', async () => {
    configured = false;
    await renderHandler();
    expect(await screen.findByText(/This app is not set up yet/)).toBeInTheDocument();
  });

  it('reloads on Try again', async () => {
    getUser.mockRejectedValue(new TypeError('Failed to fetch'));
    probeBackend.mockResolvedValue(false);
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
    await renderHandler();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(reload).toHaveBeenCalled();
  });
});
