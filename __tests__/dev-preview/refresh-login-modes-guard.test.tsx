import { render, screen } from '@testing-library/react';
import { BACKEND_KIND } from '@/lib/db/browser-client';
import { RefreshLoginModes } from '@/app/dev/refresh-login-modes/refresh-login-modes.dev';

// Under plain `npm run dev` the app talks to the real Supabase project. This dev page lists and
// decrypts the signed-in person's logins, so outside the preview backend it shows only a notice.
describe('dev page /dev/refresh-login-modes', () => {
  it('runs only against the dev preview backend', () => {
    expect(BACKEND_KIND).toBe('supabase');
    render(<RefreshLoginModes pages={{ epfo: {}, kfintech: {}, zerodha: {}, tata_aia: {}, groww: {}, icici: {} }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Start the app with npm run dev:preview to use this page.');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
