/**
 * ICICI through the engine on the hand-written pages in __fixtures__/icici and a fake host. No
 * browser and no network.
 *
 * The login page, the overview with balances hidden, the open phone menu, the deposits page's menu,
 * the logout's feedback page and the logged-out page are the pages of one visit, whose amounts and
 * counts all read 0 (__fixtures__/icici/synthetic). The overview with balances shown and the Fixed
 * Deposits list are the same pages with made-up rows that read (__fixtures__/icici/desktop), unless
 * a test asks for another. ICICI is one Angular app whose URL does not change when the eye or the
 * menu is tapped, so each state here gets its own made-up query (?fx=) the adapter ignores.
 *
 * `capture` serves ICICI's real pages from a folder outside the repo in place of the synthetic/
 * ones (icici-capture.local.test.ts, on kupraki's machine only).
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { ICICI_SEL } from '../adapters/icici';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const ICICI_FIXTURES = path.join(__dirname, '../__fixtures__/icici');
export const SEL = ICICI_SEL;

const O = 'https://retailnetbanking.icici.bank.in';
export const ICICI = {
  start: `${O}/`,
  login: `${O}/login-page`,
  overview: `${O}/overview`,
  shown: `${O}/overview?fx=shown`,
  menu: `${O}/overview?fx=menu`,
  menuDeposits: `${O}/overview?fx=menu-deposits`,
  deposits: `${O}/deposit`,
  depositsMenu: `${O}/deposit?fx=menu`,
  feedback: 'https://infinity.icici.bank.in/corp/X?FORMSGROUP_ID__=X&FED_ID=X',
  loggedOut: 'https://www.icici.bank.in/personal-banking/logout',
};

export interface IciciScenario {
  /** The saved login the app may fill (autofill tests, made-up values). Unset: none, as in user_types. */
  secrets?: SecretResolver;
  /** The overview once the eye is tapped: a file in desktop/ or synthetic/. */
  shown?: string;
  /** The Fixed Deposits list. */
  deposits?: string;
  /**
   * A capture folder outside the repo, laid out as real/<name>.html: each synthetic/<name>.html is
   * served from it instead. Pages in desktop/ are still the committed ones.
   */
  capture?: string;
}

export function iciciHost(clock: FakeClock, sc: IciciScenario = {}): FakeHost {
  const read = (rel: string) => {
    const real = sc.capture && rel.startsWith('synthetic/') ? path.join(sc.capture, 'real', rel.slice('synthetic/'.length)) : null;
    return fs.readFileSync(real ?? path.join(ICICI_FIXTURES, rel), 'utf8');
  };
  const page = (rel: string): FakePage => ({ html: read(rel), title: 'ICICI Bank- Net Banking' });
  const pages: Record<string, FakePage> = {
    [ICICI.start]: page('synthetic/login.html'),
    [ICICI.login]: page('synthetic/login.html'),
    [ICICI.overview]: page('synthetic/landing.html'),
    [ICICI.shown]: page(sc.shown ?? 'desktop/overview.html'),
    [ICICI.menu]: page('synthetic/mobile-phone-menu-open.html'),
    [ICICI.menuDeposits]: page('desktop/menu-deposits.html'),
    [ICICI.deposits]: page(sc.deposits ?? 'desktop/deposits.html'),
    [ICICI.depositsMenu]: page('synthetic/mobile-phone-menu-open-deposits.html'),
    [ICICI.feedback]: page('synthetic/mobile-logout-feedback.html'),
    [ICICI.loggedOut]: page('synthetic/logged-out.html'),
  };
  return new FakeHost({
    pages,
    clicks: {
      [ICICI.overview]: { [SEL.eye]: { goto: ICICI.shown } },
      [ICICI.shown]: { [SEL.menu]: { goto: ICICI.menu } },
      [ICICI.menu]: { [SEL.menuDeposits]: { goto: ICICI.menuDeposits }, [SEL.menuLogout]: { goto: ICICI.feedback } },
      [ICICI.menuDeposits]: { [SEL.menuFixedDeposits]: { goto: ICICI.deposits } },
      [ICICI.deposits]: { [SEL.menu]: { goto: ICICI.depositsMenu } },
      [ICICI.depositsMenu]: { [SEL.menuLogout]: { goto: ICICI.feedback } },
      [ICICI.feedback]: { [SEL.feedbackSkip]: { goto: ICICI.loggedOut } },
    },
    // The app opens ICICI's root; ICICI's router shows the login page at /login-page.
    redirects: { [ICICI.start]: ICICI.login },
    // user_types: the app never asks for the saved user ID or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/** The person signing in on ICICI's page: after `afterMs` ICICI takes them to the overview. */
export function iciciPerson(clock: FakeClock, host: FakeHost, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === ICICI.login) host.userNavigate(ICICI.overview);
  });
}

export function iciciLogin(id = 'icici-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'icici', label: 'ICICI - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
