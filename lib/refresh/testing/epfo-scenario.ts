/**
 * EPFO through the engine on its saved pages and a fake host. No browser and no network.
 *
 * Every page is hand-written (__fixtures__/epfo/make-synthetic.py) in the shape of EPFO's pages, with
 * made-up values. The home is desktop/home.html (made-up member IDs and balances), unless a test
 * asks for another file there, or for 'passbook-home': synthetic/passbook-home.html, the home whose
 * balances all read 0. EPFO's real pages stay outside the repo; epfo-capture.local.test.ts passes
 * them to epfoHost as `html`.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { EPFO_SEL } from '../adapters/epfo';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const EPFO_FIXTURES = path.join(__dirname, '../__fixtures__/epfo');
export const SEL = EPFO_SEL;

const SITE = 'https://passbook.epfindia.gov.in/MemberPassBook';
export const EPFO = {
  login: `${SITE}/login`,
  home: `${SITE}/home?token=T1`,
  passbook: `${SITE}/passbook?token=T1`,
  homeFromPassbook: `${SITE}/home?token=T2`,
  loggedOut: `${SITE}/login?fx=logged-out`,
  expired: `${SITE}/login?error=E1`,
};

export interface EpfoScenario {
  /** The home page served after login: a file in desktop/, or 'passbook-home' for synthetic/passbook-home.html (all 0). */
  home?: string;
  /** Where the person's sign-in lands: home (EPFO's own), or the passbook page (the person clicked on). */
  landing?: 'home' | 'passbook';
  /** Home's Logout ends on the logged-out login page; with 'expired', the session is gone and Home lands on /login?error=. */
  session?: 'ok' | 'expired';
  /** The login page itself redirects to a logged-in page: a session was still open. */
  sessionOpen?: boolean;
  /** The saved login the app may fill (autofill tests). Unset: none, as in user_types. */
  secrets?: SecretResolver;
}

/** The HTML of each page a session shows. */
export interface EpfoPages {
  login: string;
  home: string;
  passbook: string;
  loggedOut: string;
  expired: string;
}

const read = (rel: string) => fs.readFileSync(path.join(EPFO_FIXTURES, rel), 'utf8');

/** The committed pages for a scenario. */
export function epfoPages(sc: EpfoScenario = {}): EpfoPages {
  return {
    login: read('synthetic/passbook-login.html'),
    home: sc.home === 'passbook-home' ? read('synthetic/passbook-home.html') : read(`desktop/${sc.home ?? 'home.html'}`),
    passbook: read('synthetic/passbook-view-member1.html'),
    loggedOut: read('synthetic/passbook-logged-out.html'),
    expired: read('synthetic/passbook-back-after-logout.html'),
  };
}

export function epfoHost(clock: FakeClock, sc: EpfoScenario = {}, html: EpfoPages = epfoPages(sc)): FakeHost {
  const pages: Record<string, FakePage> = {
    [EPFO.login]: { html: html.login, title: 'EPFO | Member Passbook' },
    [EPFO.home]: { html: html.home, title: 'EPFO | Member Passbook | Home' },
    [EPFO.homeFromPassbook]: { html: html.home, title: 'EPFO | Member Passbook | Home' },
    [EPFO.passbook]: { html: html.passbook, title: 'EPFO | Member Passbook | Passbook' },
    [EPFO.loggedOut]: { html: html.loggedOut, title: 'EPFO | Member Passbook' },
    [EPFO.expired]: { html: html.expired, title: 'EPFO | Member Passbook' },
  };
  const afterHome = sc.session === 'expired' ? EPFO.expired : EPFO.homeFromPassbook;
  return new FakeHost({
    pages,
    clicks: {
      [EPFO.home]: { [SEL.logout]: { goto: EPFO.loggedOut } },
      [EPFO.homeFromPassbook]: { [SEL.logout]: { goto: EPFO.loggedOut } },
      [EPFO.passbook]: { [SEL.homeLink]: { goto: afterHome }, [SEL.logout]: { goto: EPFO.loggedOut } },
    },
    redirects: sc.sessionOpen ? { [EPFO.login]: EPFO.home } : {},
    // user_types: the app never asks for the saved UAN or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/** The person signing in on EPFO's page: after `afterMs` the page's own script takes them in. */
export function epfoPerson(clock: FakeClock, host: FakeHost, sc: EpfoScenario = {}, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === EPFO.login) host.userNavigate(sc.landing === 'passbook' ? EPFO.passbook : EPFO.home);
  });
}

export function epfoLogin(id = 'epfo-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'epfo', label: 'EPFO - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
