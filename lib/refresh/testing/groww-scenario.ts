/**
 * Groww's phone site through the engine on its hand-written pages and a fake host, at phone width
 * (what the app uses). No browser and no network. Every page is SYNTHETIC
 * (__fixtures__/groww/make-synthetic.py): real pages never go into git.
 *
 * Groww is one Next.js app: after login every change is a route change, or a redraw in place (a
 * column switch). A route change is a click that goes to the route's URL here; a redraw is a morph.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { GROWW_SEL } from '../adapters/groww';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { LoginTarget } from '../types';

export const GROWW_FIXTURES = path.join(__dirname, '../__fixtures__/groww');
export const SEL = GROWW_SEL;

const G = 'https://groww.in';
export const GROWW = {
  landing: `${G}/`,
  login: `${G}/login`,
  explore: `${G}/stocks/user/explore`,
  stocks: `${G}/stocks/user/investments`,
  funds: `${G}/mutual-funds/user/dashboard`,
};

export interface GrowwScenario {
  /** The stocks list served once its column shows current values: a file in mobile/ (default stocks.html). */
  stocks?: string;
  /** The stocks list as it first opens, when it opens on another column (default: as `stocks`). */
  stocksFirst?: string;
  /** The funds list once its column shows current values: a file in mobile/ (default funds.html). */
  funds?: string;
  /** The funds list as it first opens, before the column switch (default funds-day-change.html). */
  fundsFirst?: string;
  /** Mutual Funds lands on the sign-in page: the session ended. */
  sessionLost?: boolean;
}

const read = (rel: string) => fs.readFileSync(path.join(GROWW_FIXTURES, 'mobile', rel), 'utf8');
const page = (file: string, title = 'Groww'): FakePage => ({ html: read(file), title });

export function growwHost(clock: FakeClock, sc: GrowwScenario = {}): FakeHost {
  const first = sc.fundsFirst ?? 'funds-day-change.html';
  return new FakeHost({
    pages: {
      [GROWW.landing]: page('landing.html'),
      [GROWW.login]: page('login.html'),
      [GROWW.explore]: page('explore.html'),
      [GROWW.stocks]: page(sc.stocksFirst ?? sc.stocks ?? 'stocks.html'),
      'groww:stocks-current': page(sc.stocks ?? 'stocks.html'),
      [GROWW.funds]: page(first),
      // The funds list redrawn after its column switch.
      'groww:funds-current': page(sc.funds ?? 'funds.html'),
    },
    clicks: {
      [GROWW.explore]: { [SEL.dashboardTab]: { goto: GROWW.stocks }, [SEL.barFunds]: { goto: sc.sessionLost ? GROWW.login : GROWW.funds } },
      [GROWW.stocks]: { [SEL.stockSwitch]: { morph: 'groww:stocks-current' }, [SEL.barFunds]: { goto: sc.sessionLost ? GROWW.login : GROWW.funds } },
      [GROWW.funds]: { [SEL.fundSwitch]: { morph: 'groww:funds-current' }, [SEL.barStocks]: { goto: GROWW.stocks } },
    },
    redirects: {},
    // user_types: the app never asks for the saved email or PIN.
    secrets: fixedSecrets({}),
    clock,
  });
}

/** The person signing in on Groww's pages (email, password, OTP, PIN): after `afterMs` they are on Explore. */
export function growwPerson(clock: FakeClock, host: FakeHost, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === GROWW.landing || host.currentUrl === GROWW.login) host.userNavigate(GROWW.explore);
  });
}

export function growwLogin(id = 'groww-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'groww', label: 'Groww - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
