import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const replace = vi.fn();
const router = { replace, push: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/auth/login',
}));

const db = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: null } })),
    signInWithPassword: vi.fn(async () => ({ error: null })),
  },
};
vi.mock('@/lib/db/client', () => ({ getDb: () => db }));

let landing = '/';
vi.mock('@/lib/landing', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/landing')>()),
  resolveLanding: async () => landing,
}));

const NOW = Date.now();

async function signIn() {
  const { default: LoginPage } = await import('@/app/auth/login/page');
  render(<LoginPage />);
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'asha@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'preview-pass' } });
  fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
}

describe('sign-in after a shared link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    landing = '/';
  });

  it('opens the kept day link for a member', async () => {
    window.sessionStorage.setItem('pf-link-target', JSON.stringify({ kind: 'day', date: '2026-12-12', at: NOW }));
    await signIn();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/day-wise?date=2026-12-12'));
    expect(window.sessionStorage.getItem('pf-link-target')).toBeNull();
  });

  it('keeps invitations first and leaves the link for later', async () => {
    landing = '/invitations';
    window.sessionStorage.setItem('pf-link-target', JSON.stringify({ kind: 'day', date: '2026-12-12', at: NOW }));
    await signIn();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/invitations'));
  });

  it('lands on Home when nothing was kept', async () => {
    await signIn();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  });

  it('opens the kept day link when already signed in', async () => {
    db.auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } } as never);
    window.sessionStorage.setItem('pf-link-target', JSON.stringify({ kind: 'day', date: '2026-12-12', at: NOW }));
    const { default: LoginPage } = await import('@/app/auth/login/page');
    render(<LoginPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/day-wise?date=2026-12-12'));
    expect(window.sessionStorage.getItem('pf-link-target')).toBeNull();
  });

  it('keeps invitations first when already signed in', async () => {
    landing = '/invitations';
    db.auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } } as never);
    window.sessionStorage.setItem('pf-link-target', JSON.stringify({ kind: 'day', date: '2026-12-12', at: NOW }));
    const { default: LoginPage } = await import('@/app/auth/login/page');
    render(<LoginPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/invitations'));
    expect(window.sessionStorage.getItem('pf-link-target')).not.toBeNull();
  });
});
