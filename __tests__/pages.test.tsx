import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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
// Stable, as in AuthHandler, where db and user are state.
const session = { db: {}, user: { id: 'u-1', email: 'kabir@example.com' } };
vi.mock('@/components/auth-handler', () => ({
  useSession: () => session,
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
    // Skip would loop back here, so it is not offered either.
    expect(screen.queryByText('Skip for now')).not.toBeInTheDocument();
  });

  it('says so again and keeps focus on Try again when the retry fails too', async () => {
    fetchPendingInvitations.mockReset();
    fetchPendingInvitations.mockResolvedValue({ ok: false, error: 'network' });
    getMyMembership.mockResolvedValue({ ok: true, value: null });
    const { default: InvitationsPage } = await import('@/app/invitations/page');
    render(<InvitationsPage />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    retry.focus();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const before = screen.getByRole('alert');
      fireEvent.click(retry);
      // Nothing new is announced while the read runs.
      expect(screen.getByRole('alert')).toBe(before);
      // After the failed read, one sentence in a freshly inserted alert node.
      await waitFor(() => expect(screen.getByRole('alert')).not.toBe(before));
      expect(screen.getAllByText('We could not load your invitations. Try again.')).toHaveLength(1);
    }
    expect(fetchPendingInvitations).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try again' }));
  });

  it('keeps focus on the page after Try again', async () => {
    fetchPendingInvitations
      .mockResolvedValueOnce({ ok: false, error: 'network' })
      .mockResolvedValueOnce({ ok: true, value: [{ id: 'i-1', familyId: 'f-1', displayName: 'Kabir', familyName: 'The Sharma family' }] });
    getMyMembership.mockResolvedValue({ ok: true, value: null });
    const { default: InvitationsPage } = await import('@/app/invitations/page');
    render(<InvitationsPage />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    expect(await screen.findByText('The Sharma family')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Your invitations have loaded.'));
    expect(document.activeElement).toContainElement(screen.getByRole('status'));
  });
});
