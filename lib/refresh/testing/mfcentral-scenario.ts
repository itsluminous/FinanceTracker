/**
 * MF Central's investor site through the engine on its hand-written pages and a fake host, at
 * phone width (what the app uses). No browser and no network. Every page is SYNTHETIC
 * (__fixtures__/mfcentral/make-synthetic.py): real pages never go into git.
 *
 * MF Central is one React app: after login every change is a route change, or a redraw in place
 * (the menu opening). A route change is a click that goes to the route's URL here; the portfolio's
 * tabs keep its path, so each tab's page is told apart by a fragment the adapter ignores.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { MFCENTRAL_SEL } from '../adapters/mfcentral';
import { FakeHost, fixedSecrets, type FakePage, type Transition } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const MFCENTRAL_FIXTURES = path.join(__dirname, '../__fixtures__/mfcentral');
export const SEL = MFCENTRAL_SEL;

const A = 'https://app.mfcentral.com';
export const MFC = {
  signin: `${A}/investor/signin`,
  home: `${A}/portal/home`,
  portfolio: `${A}/portal/portfolio`,
  soa: `${A}/portal/portfolio#soa`,
  demat: `${A}/portal/portfolio#demat`,
  alpha: `${A}/portal/zz-alpha-mutual-fund/A`,
  beta: `${A}/portal/zz-beta-mutual-fund/B`,
  gamma: `${A}/portal/zz-gamma-mutual-fund/G`,
  dematAlpha: `${A}/portal/zz-alpha-mutual-fund/D`,
};

export const card = (n: number) => `${SEL.cards}:nth-of-type(${n})`;
export const FUND_TAB = '#portfolio-funds-tabs-tab-2';

export interface MfcScenario {
  /** The saved login the app may fill (autofill tests, made-up values). Unset: none, as in user_types. */
  secrets?: SecretResolver;
  /** The SoA list once its Fund House tab is open: a file in mobile/ (default portfolio-soa.html). */
  soa?: string;
  /** The Demat list (default portfolio-demat.html). */
  demat?: string;
  /** A fund house's page, by its URL key in MFC (alpha, beta, gamma, dematAlpha). */
  groups?: Partial<Record<'alpha' | 'beta' | 'gamma' | 'dematAlpha', string>>;
  /** The back arrow from this fund house's page lands on the sign-in page: the session ended. */
  sessionLostAfter?: 'alpha' | 'beta' | 'gamma';
  /** The dashboard after login, before the person closes anything (default dashboard.html). */
  dashboard?: string;
}

/**
 * MF Central marks its menu button aria-hidden. The phone host does not read aria-hidden when it
 * judges a tap (ScriptBuilder ACTIONABLE: disabled, inert, computed style and size only), but this
 * fake host does (isTargetActionable), so the mark is taken off the button here, in memory only.
 */
const read = (rel: string) =>
  fs.readFileSync(path.join(MFCENTRAL_FIXTURES, 'mobile', rel), 'utf8').replace('class="mobile-toggle mobile_mode" aria-hidden="true"', 'class="mobile-toggle mobile_mode"');
const page = (file: string, title = 'MFCentral'): FakePage => ({ html: read(file), title });

export function mfcentralHost(clock: FakeClock, sc: MfcScenario = {}): FakeHost {
  const g = { alpha: 'group-soa-alpha.html', beta: 'group-soa-beta.html', gamma: 'group-soa-gamma.html', dematAlpha: 'group-demat-alpha.html', ...sc.groups };
  const back = (key: 'alpha' | 'beta' | 'gamma' | 'dematAlpha'): Record<string, Transition> => ({
    [SEL.back]: { goto: sc.sessionLostAfter === key ? MFC.signin : MFC.portfolio },
    [SEL.profile]: { morph: `mfc:${key}-profile` },
  });
  const profileOn = (file: string) => {
    // The page with the profile menu open over it, for the logout.
    const html = read(file).replace('</div></body>', `${read('profile-menu.html').match(/<div role="presentation" class="MuiPopover-root" id="profile-dropdown"[\s\S]*?<\/ul><\/div><\/div>/)?.[0] ?? ''}</div></body>`);
    return { html, title: 'MFCentral' };
  };
  return new FakeHost({
    pages: {
      [MFC.signin]: page('signin.html'),
      [MFC.home]: page(sc.dashboard ?? 'dashboard.html'),
      'mfc:menu': page('dashboard-menu.html'),
      'mfc:home-profile': page('profile-menu.html'),
      [MFC.portfolio]: page('portfolio-allocation.html'),
      [MFC.soa]: page(sc.soa ?? 'portfolio-soa.html'),
      [MFC.demat]: page(sc.demat ?? 'portfolio-demat.html'),
      [MFC.alpha]: page(g.alpha),
      [MFC.beta]: page(g.beta),
      [MFC.gamma]: page(g.gamma),
      [MFC.dematAlpha]: page(g.dematAlpha),
      'mfc:alpha-profile': profileOn(g.alpha),
      'mfc:beta-profile': profileOn(g.beta),
      'mfc:gamma-profile': profileOn(g.gamma),
      'mfc:dematAlpha-profile': profileOn(g.dematAlpha),
    },
    clicks: {
      [MFC.home]: { [SEL.menuButton]: { morph: 'mfc:menu' }, [SEL.navPortfolio]: { goto: MFC.portfolio }, [SEL.profile]: { morph: 'mfc:home-profile' }, [SEL.logout]: { goto: MFC.signin } },
      [MFC.portfolio]: { [FUND_TAB]: { goto: MFC.soa }, [SEL.dematTab]: { goto: MFC.demat } },
      [MFC.soa]: { [card(1)]: { goto: MFC.alpha }, [card(2)]: { goto: MFC.beta }, [card(3)]: { goto: MFC.gamma }, [SEL.dematTab]: { goto: MFC.demat } },
      [MFC.demat]: { [card(1)]: { goto: MFC.dematAlpha }, [SEL.soaTab]: { goto: MFC.portfolio } },
      [MFC.alpha]: { ...back('alpha'), [SEL.logout]: { goto: MFC.signin } },
      [MFC.beta]: { ...back('beta'), [SEL.logout]: { goto: MFC.signin } },
      [MFC.gamma]: { ...back('gamma'), [SEL.logout]: { goto: MFC.signin } },
      [MFC.dematAlpha]: { ...back('dematAlpha'), [SEL.logout]: { goto: MFC.signin } },
    },
    redirects: {},
    // user_types: the app never asks for the saved PAN or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/** The person signing in on MF Central's pages (PAN, password, CAPTCHA, security answer): after `afterMs` they are on the dashboard. */
export function mfcentralPerson(clock: FakeClock, host: FakeHost, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === MFC.signin) host.userNavigate(MFC.home);
  });
}

export function mfcentralLogin(id = 'mfc-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'mf_central', label: 'MF Central - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
