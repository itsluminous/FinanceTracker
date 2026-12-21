/**
 * SBI through the engine on its saved pages and a fake host. No browser and no network.
 *
 * Every page is hand-written (__fixtures__/sbi/make-synthetic.py): real pages never go into git.
 * The login page, the landing page, the closed one-view page, the logout dialogs and the page after
 * logout are in synthetic/. The one-view page with a section open and made-up rows is in desktop/,
 * unless a test asks for another. YONO is one Angular app whose URL does not change when a section
 * opens or a dialog shows, so each state here gets its own made-up query (?fx=) the adapter ignores.
 *
 * `capture` serves SBI's real pages from a folder outside the repo in place of the synthetic/
 * ones (sbi-capture.local.test.ts, on kupraki's machine only).
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { SBI_SEL } from '../adapters/sbi';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const SBI_FIXTURES = path.join(__dirname, '../__fixtures__/sbi');
export const SEL = SBI_SEL;

const ORIGIN = 'https://yonoretail.sbi.bank.in';
const OV = `${ORIGIN}/home/landingPage/oneViewStatement/one-view-statements`;
export const SBI = {
  start: `${ORIGIN}/`,
  login: `${ORIGIN}/registration/welcome`,
  home: `${ORIGIN}/home/landingPage/homePage`,
  oneView: OV,
  txn: `${OV}?fx=txn`,
  deposits: `${OV}?fx=deposits`,
  menu: `${OV}?fx=menu`,
  confirm: `${OV}?fx=confirm`,
  feedback: `${OV}?fx=feedback`,
  loggedOut: `${ORIGIN}/registration/welcome?fx=logged-out`,
};
export const TXN_HEADER = 'app-one-view div.section.section-border-txn > div.header';
export const DEPOSIT_HEADER = 'app-one-view div.section.section-border-deposit > div.header';

export interface SbiScenario {
  /** The saved login the app may fill (autofill tests, made-up values). Unset: none, as in user_types. */
  secrets?: SecretResolver;
  /** The one-view page with Transaction Accounts open: a file in desktop/ or synthetic/. */
  txn?: string;
  /** The one-view page with Deposits open. */
  deposits?: string;
  /** Where the person's sign-in lands. */
  landing?: 'home' | 'oneView';
  /** The menu's Logout does nothing (as when the phone menu is not where the reader looks). */
  menuBroken?: boolean;
  /**
   * A capture folder outside the repo, laid out as real/<name>.html: each synthetic/<name>.html is
   * served from it instead. Pages in desktop/ are still the committed ones.
   */
  capture?: string;
}

export function sbiHost(clock: FakeClock, sc: SbiScenario = {}): FakeHost {
  const read = (rel: string) => {
    const real = sc.capture && rel.startsWith('synthetic/') ? path.join(sc.capture, 'real', rel.slice('synthetic/'.length)) : null;
    return fs.readFileSync(real ?? path.join(SBI_FIXTURES, rel), 'utf8');
  };
  const page = (rel: string): FakePage => ({ html: read(rel), title: 'YONO SBI' });
  const pages: Record<string, FakePage> = {
    [SBI.start]: page('synthetic/login.html'),
    [SBI.login]: page('synthetic/login.html'),
    [SBI.home]: page('synthetic/landing.html'),
    [SBI.oneView]: page('synthetic/one-view.html'),
    [SBI.txn]: page(sc.txn ?? 'desktop/one-view-txn.html'),
    [SBI.deposits]: page(sc.deposits ?? 'desktop/one-view-deposits.html'),
    [SBI.menu]: page('desktop/menu-open.html'),
    [SBI.confirm]: page('synthetic/logout-confirm.html'),
    [SBI.feedback]: page('synthetic/logout-feedback.html'),
    [SBI.loggedOut]: page('synthetic/logged-out.html'),
  };
  const onOneView = { [TXN_HEADER]: { goto: SBI.txn }, [DEPOSIT_HEADER]: { goto: SBI.deposits }, [SEL.menu]: { goto: SBI.menu } };
  return new FakeHost({
    pages,
    clicks: {
      [SBI.home]: { [SEL.viewAll]: { goto: SBI.oneView }, [SEL.menu]: { goto: SBI.menu } },
      [SBI.oneView]: onOneView,
      [SBI.txn]: onOneView,
      [SBI.deposits]: onOneView,
      [SBI.menu]: sc.menuBroken ? {} : { [SEL.menuLogout]: { goto: SBI.confirm } },
      [SBI.confirm]: { [SEL.logoutYes]: { goto: SBI.feedback } },
      [SBI.feedback]: { [SEL.feedbackSkip]: { goto: SBI.loggedOut } },
    },
    // The app opens SBI's root; YONO's router shows the login page at /registration/welcome.
    redirects: { [SBI.start]: SBI.login },
    // user_types: the app never asks for the saved username or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/** The person signing in on SBI's page: after `afterMs` YONO takes them in. */
export function sbiPerson(clock: FakeClock, host: FakeHost, sc: SbiScenario = {}, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === SBI.login) host.userNavigate(sc.landing === 'oneView' ? SBI.oneView : SBI.home);
  });
}

export function sbiLogin(id = 'sbi-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'sbi', label: 'SBI - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
