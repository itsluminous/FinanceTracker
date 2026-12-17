import { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const replace = vi.fn();
const query = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams(query.search),
}));

const lock = vi.hoisted(() => ({ status: 'disabled' as string | null }));
vi.mock('@/components/app-lock/app-lock-provider', () => ({ useAppLockStatus: () => lock.status }));

const links = vi.hoisted(() => ({ pending: [] as Array<string | null>, fire: null as null | (() => void) }));
vi.mock('@/lib/native/app-links', () => ({
  takePendingAppLink: async () => links.pending.shift() ?? null,
  onAppLink: (fn: () => void) => {
    links.fire = fn;
    return () => {
      links.fire = null;
    };
  },
}));

import { AppLinkRouter } from '@/components/app-links/app-link-router';
import { LinkNote } from '@/components/app-links/link-note';

const HOST = 'https://the-finance-tracker-app.vercel.app';

beforeEach(() => {
  vi.clearAllMocks();
  lock.status = 'disabled';
  links.pending = [];
  links.fire = null;
  query.search = '';
  window.history.replaceState(null, '', '/');
});

describe('LinkNote', () => {
  it.each([
    ['bad-date', 'That link had a date we could not read. Here is Home.'],
    ['unknown', 'That link is not a page in the app. Here is Home.'],
  ])('says why Home opened for ?link=%s and clears the address', async (value, text) => {
    query.search = `?link=${value}`;
    render(<LinkNote />);
    // The region is there empty first, so the note arrives as a change a screen reader announces.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text));
    expect(replace).toHaveBeenCalledWith('/', { scroll: false });
  });

  it.each(['', '?link=<b>x</b>', '?link=toString', '?link=__proto__'])('shows nothing for %s', (search) => {
    query.search = search;
    render(<LinkNote />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps the note when the page re-renders while the address is cleared', async () => {
    query.search = '?link=unknown';
    // StrictMode runs each effect twice; replace() never adds a history entry, and the note still shows.
    const { rerender } = render(<StrictMode><LinkNote /></StrictMode>);
    rerender(<StrictMode><LinkNote /></StrictMode>);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('That link is not a page in the app. Here is Home.'));
  });

  it('reads the router query when the browser address still shows the page that redirected', async () => {
    // Day-wise sends a bad date to Home with router.replace. Home renders before the address changes.
    window.history.replaceState(null, '', '/day-wise?date=2026-02-30');
    query.search = '?link=bad-date';
    render(<LinkNote />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('That link had a date we could not read. Here is Home.'));
  });
});

describe('AppLinkRouter', () => {
  it('opens a day link the app was started with', async () => {
    links.pending = [`${HOST}/day-wise?date=2026-12-12&amount=9`];
    render(<AppLinkRouter />);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/day-wise?date=2026-12-12'));
  });

  it('waits for the app lock to open', async () => {
    lock.status = 'locked';
    links.pending = [`${HOST}/day-wise?date=2026-12-12`];
    const view = render(<AppLinkRouter />);
    await act(async () => {});
    expect(push).not.toHaveBeenCalled();
    lock.status = 'unlocked';
    view.rerender(<AppLinkRouter />);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/day-wise?date=2026-12-12'));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('opens a link that arrives while the app runs, and sends other pages to Home with a note', async () => {
    render(<AppLinkRouter />);
    await act(async () => {});
    links.pending = [`${HOST}/reports`];
    await act(async () => links.fire?.());
    await waitFor(() => expect(push).toHaveBeenCalledWith('/?link=unknown'));
  });

  it('ignores links to other sites', async () => {
    links.pending = ['https://evil.example/day-wise?date=2026-12-12'];
    render(<AppLinkRouter />);
    await act(async () => {});
    expect(push).not.toHaveBeenCalled();
  });
});
