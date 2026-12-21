/**
 * Canara through the engine on its saved pages and a fake host. No browser and no network.
 *
 * Every page is hand-written (__fixtures__/canara/make-synthetic.py): real pages never go into git.
 * The pages of one visit, where every amount and count reads 0, are in synthetic/; the same pages
 * with made-up rows, and one per rule the reader enforces, are in mobile/. The engine runs serve the
 * lean mobile/ pages (the login page, My Net Worth, the open menu and the page after Logout) and
 * the landing page with Canara's app notice shown, unless a test asks for another. Canara is one
 * Oracle JET app whose address does not change for a tap on a tab or a notice, so each state here
 * gets its own made-up fx= query the adapter ignores.
 *
 * `capture` serves Canara's real pages from a folder outside the repo in place of the synthetic/
 * ones (canara-capture.local.test.ts, on kupraki's machine only).
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { CANARA_SEL } from '../adapters/canara';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const CANARA_FIXTURES = path.join(__dirname, '../__fixtures__/canara');
export const SEL = CANARA_SEL;

const O = 'https://online.canarabank.bank.in';
export const CANARA = {
  start: `${O}/`,
  login: `${O}/?module=login`,
  landing: `${O}/?module=customer`,
  home: `${O}/?module=customer&fx=home`,
  menu: `${O}/?module=customer&fx=menu`,
  accounts: `${O}/?module=customer&page=X&fx=accounts`,
  deposits: `${O}/?module=customer&page=X&fx=deposits`,
  loggedOut: `${O}/?module=customer&page=X&fx=logged-out`,
};

export interface CanaraScenario {
  /** The saved login the app may fill (autofill tests, made-up values). Unset: none, as in user_types. */
  secrets?: SecretResolver;
  /** The page right after login: a file in mobile/ or synthetic/. Default: the landing page with the app notice shown. */
  landing?: string;
  /** The Current & Savings tab. */
  accounts?: string;
  /** The Term Deposits tab. */
  deposits?: string;
  /**
   * A capture folder outside the repo, laid out as real/<name>.html: each synthetic/<name>.html is
   * served from it instead. Pages in mobile/ are still the committed ones.
   */
  capture?: string;
}

export function canaraHost(clock: FakeClock, sc: CanaraScenario = {}): FakeHost {
  const read = (rel: string) => {
    const real = sc.capture && rel.startsWith('synthetic/') ? path.join(sc.capture, 'real', rel.slice('synthetic/'.length)) : null;
    return fs.readFileSync(real ?? path.join(CANARA_FIXTURES, rel), 'utf8');
  };
  const page = (rel: string): FakePage => ({ html: read(rel), title: 'Canara Bank - Netbanking Login' });
  const logout = { [SEL.logout]: { goto: CANARA.loggedOut } };
  return new FakeHost({
    pages: {
      [CANARA.start]: page('mobile/login.html'),
      [CANARA.login]: page('mobile/login.html'),
      [CANARA.landing]: page(sc.landing ?? 'mobile/landing-app-qr.html'),
      [CANARA.home]: page('mobile/home.html'),
      [CANARA.menu]: page('mobile/menu.html'),
      [CANARA.accounts]: page(sc.accounts ?? 'mobile/accounts.html'),
      [CANARA.deposits]: page(sc.deposits ?? 'mobile/deposits.html'),
      [CANARA.loggedOut]: page('mobile/logged-out.html'),
    },
    clicks: {
      [CANARA.landing]: { [SEL.appNoticeOk]: { goto: CANARA.home }, [SEL.menu]: { goto: CANARA.menu }, ...logout },
      [CANARA.home]: { [SEL.menu]: { goto: CANARA.menu }, ...logout },
      [CANARA.menu]: { [SEL.menuSummary]: { goto: CANARA.accounts }, ...logout },
      [CANARA.accounts]: { [SEL.tabDeposits]: { goto: CANARA.deposits }, ...logout },
      [CANARA.deposits]: { [SEL.tabBalances]: { goto: CANARA.accounts }, ...logout },
    },
    // The app opens Canara's root; Canara's router shows the login page at ?module=login.
    redirects: { [CANARA.start]: CANARA.login },
    // user_types: the app never asks for the saved user ID or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/** The person signing in on Canara's page (user ID, password, CAPTCHA, OTP): after `afterMs` Canara takes them in. */
export function canaraPerson(clock: FakeClock, host: FakeHost, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === CANARA.login) host.userNavigate(CANARA.landing);
  });
}

export function canaraLogin(id = 'canara-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'canara', label: 'Canara - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
