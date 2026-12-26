/** The notice for a login skipped because its last login failed (cause login_failed). */
import { fireEvent, render, screen } from '@testing-library/react';
import '@/lib/i18n';
import { LoginBlockNotice } from '../login-block-notice';

const block = (limit: number) => ({ loginId: 'epfo-1', loginLabel: 'EPFO - Ravi', providerName: 'EPFO', cause: 'login_failed' as const, limit, cleared: false });

describe('LoginBlockNotice: a failed login', () => {
  it('says the last login did not go through and what to check, then asks before trying again', () => {
    render(<LoginBlockNotice block={block(0)} where="start" onClear={async () => true} canClear />);
    const notice = screen.getByTestId('block-epfo-1');
    expect(notice).toHaveTextContent('EPFO - Ravi is skipped');
    expect(notice).toHaveTextContent('The last login to EPFO may have reached the site but did not finish, so EPFO may have counted it as a try. The app will not log in to it again until you check.');
    expect(notice).toHaveTextContent('This refresh skips this login.');
    fireEvent.click(screen.getByRole('button', { name: 'I checked. Try this login again' }));
    // A provider with no attempt limit: no count of tries is promised.
    expect(notice).toHaveTextContent('The next refresh then logs in to EPFO again.');
    expect(notice).not.toHaveTextContent('at most');
  });

  it('a bank that locks after a few tries still says how many the app makes', () => {
    render(<LoginBlockNotice block={{ ...block(3), providerName: 'PNB' }} where="summary" onClear={async () => true} canClear />);
    fireEvent.click(screen.getByRole('button', { name: 'I checked. Try this login again' }));
    expect(screen.getByTestId('block-epfo-1')).toHaveTextContent('at most 2 times before PNB accepts it');
  });
});
