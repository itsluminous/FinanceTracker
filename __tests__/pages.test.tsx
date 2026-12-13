import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/',
}));

vi.mock('@/lib/db/browser-client', () => ({
  BACKEND_KIND: 'supabase',
  createBrowserDb: () => null,
  probeBackend: vi.fn(),
}));

const fetchPendingInvitations = vi.fn();
const getMyMembership = vi.fn();
vi.mock('@/lib/db/invitations', () => ({
  fetchPendingInvitations: (...args: unknown[]) => fetchPendingInvitations(...args),
  acceptInvitation: vi.fn(),
  declineInvitation: vi.fn(),
}));
vi.mock('@/lib/db/families', () => ({
  getMyMembership: (...args: unknown[]) => getMyMembership(...args),
}));
vi.mock('@/components/auth-handler', () => ({
  useSession: () => ({ db: {}, user: { id: 'u-1', email: 'kabir@example.com' } }),
}));

describe('sign-in page', () => {
  it('prerenders as the loading screen, never the not-set-up note', async () => {
    const { renderToString } = await import('react-dom/server');
    const { default: LoginPage } = await import('@/app/auth/login/page');
    const html = renderToString(<LoginPage />);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('not set up');
    expect(html).not.toContain('cannot reach');
  });

  it('names the browser tab after the page', async () => {
    const { default: LoginPage } = await import('@/app/auth/login/page');
    render(<LoginPage />);
    expect(document.title).toBe('Sign in | Finance Tracker');
  });
});

describe('invitations page', () => {
  it('shows a failed read with Try again and never offers a new family', async () => {
    fetchPendingInvitations.mockResolvedValue({ ok: false, error: 'network' });
    getMyMembership.mockResolvedValue({ ok: true, value: null });
    const { default: InvitationsPage } = await import('@/app/invitations/page');
    render(<InvitationsPage />);
    expect(await screen.findByText('We could not load your invitations. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Start your own family instead')).not.toBeInTheDocument();
    expect(screen.queryByText(/no invitations/i)).not.toBeInTheDocument();
  });
});
