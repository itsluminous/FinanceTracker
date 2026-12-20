import { render, screen } from '@testing-library/react';
import { BACKEND_KIND } from '@/lib/db/browser-client';
import { RefreshFromSettings } from '@/app/dev/refresh-from-settings/refresh-from-settings.dev';

// Under plain `npm run dev` the app talks to the real Supabase project. The dev Refresh page lists
// and decrypts the signed-in person's logins, so outside the preview backend it shows only a notice.
describe('dev page /dev/refresh-from-settings', () => {
  it('runs only against the dev preview backend', () => {
    expect(BACKEND_KIND).toBe('supabase');
    render(<RefreshFromSettings pages={{}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Start the app with npm run dev:preview to use this page.');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
