/**
 * Zerodha Kite through the engine on its hand-written pages and a fake host, at phone width (what
 * the app uses). No browser and no network. Every page is SYNTHETIC
 * (__fixtures__/zerodha/make-synthetic.py): real pages never go into git.
 *
 * Kite is one app: after login every change is a route change or a redraw in place. A route change
 * is a click that goes to the route's URL here; the menu opening and the notice closing are redraws
 * of the same URL (morph).
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { ZERODHA_SEL } from '../adapters/zerodha';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const ZERODHA_FIXTURES = path.join(__dirname, '../__fixtures__/zerodha');
export const SEL = ZERODHA_SEL;

const K = 'https://kite.zerodha.com';
export const KITE = {
  login: `${K}/`,
  dashboard: `${K}/dashboard`,
  equity: `${K}/holdings/equity`,
  all: `${K}/holdings/all`,
  loggedOut: `${K}/#loggedout`,
};

export interface ZerodhaScenario {
  /** The saved login the app may fill (autofill tests, made-up values). Unset: none, as in user_types. */
  secrets?: SecretResolver;
  /** The All tab served: a file in mobile/ (default holdings-all.html). */
  all?: string;
  /** The Holdings link lands on the sign-in page: the session ended. */
  sessionLost?: boolean;
}

const read = (rel: string) => fs.readFileSync(path.join(ZERODHA_FIXTURES, 'mobile', rel), 'utf8');
const page = (file: string, title = 'Kite'): FakePage => ({ html: read(file), title });

/** The account menu as drawn when open, from the hand-written page that has it. */
const NAV = /<nav aria-label="Account" class="user-nav">[\s\S]*?<\/nav>/;
const OPEN_NAV = (NAV.exec(read('holdings-all-menu.html')) ?? [''])[0];
/** `file` with its account menu open: the same page redrawn. */
const withMenu = (file: string): FakePage => ({ html: read(file).replace(NAV, OPEN_NAV), title: 'Kite' });

export function zerodhaHost(clock: FakeClock, sc: ZerodhaScenario = {}): FakeHost {
  const all = sc.all ?? 'holdings-all.html';
  return new FakeHost({
    pages: {
      [KITE.login]: page('login.html'),
      [KITE.dashboard]: page('dashboard-disclosure.html'),
      [KITE.equity]: page('holdings-equity.html'),
      [KITE.all]: page(all),
      [KITE.loggedOut]: page('logged-out.html'),
      // Redraws in place.
      'kite:dashboard': page('dashboard.html'),
      'kite:dashboard-menu': page('dashboard-menu.html'),
      'kite:all-menu': withMenu(all),
    },
    clicks: {
      [KITE.dashboard]: {
        [SEL.menuButton]: { morph: 'kite:dashboard-menu' },
        [SEL.menuHoldings]: { goto: sc.sessionLost ? KITE.login : KITE.equity },
        'dialog.risk-disclosure-modal-modal button.button-blue': { morph: 'kite:dashboard' },
        [SEL.menuLogout]: { goto: KITE.loggedOut },
      },
      [KITE.equity]: { [SEL.allTab]: { goto: KITE.all }, [SEL.menuButton]: { morph: 'kite:all-menu' }, [SEL.menuLogout]: { goto: KITE.loggedOut } },
      [KITE.all]: { [SEL.menuButton]: { morph: 'kite:all-menu' }, [SEL.menuLogout]: { goto: KITE.loggedOut } },
    },
    redirects: {},
    // user_types: the app never asks for the saved client ID or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/**
 * The person signing in on Kite's page: after `afterMs` they are on the dashboard with the
 * Disclosures notice up, and `closeMs` later they tap its "I understand" (never, when null).
 */
export function zerodhaPerson(clock: FakeClock, host: FakeHost, afterMs = 20_000, closeMs: number | null = 5_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl !== KITE.login) return;
    host.userNavigate(KITE.dashboard);
    if (closeMs !== null) void clock.sleep(closeMs).then(() => host.userClick('dialog.risk-disclosure-modal-modal button.button-blue'));
  });
}

export function zerodhaLogin(id = 'zerodha-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'zerodha', label: 'Zerodha - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
