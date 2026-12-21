/**
 * Protean CRA through the engine on its hand-written pages and a fake host. No browser and no
 * network. Every page is SYNTHETIC (__fixtures__/protean/make-synthetic.py): real pages never go
 * into git.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { PROTEAN_SEL } from '../adapters/protean';
import { FakeHost, fixedSecrets, type FakePage } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const PROTEAN_FIXTURES = path.join(__dirname, '../__fixtures__/protean');
export const SEL = PROTEAN_SEL;

const SITE = 'https://cra.nps-proteantech.in/CRA';
export const PROTEAN = {
  login: `${SITE}/`,
  landing: `${SITE}/LogonPwdSuccess.do`,
  home: `${SITE}/LogonHome.do?ID=T1&getName=T2`,
  holding: `${SITE}/SOTAccountDetails.do?ID=T3&getName=T4`,
  loggedOut: `${SITE}/Log-Off.do?ID=T5&getName=T6`,
};

export interface ProteanScenario {
  /** The saved login the app may fill (autofill tests, made-up values). Unset: none, as in user_types. */
  secrets?: SecretResolver;
  /** The holding page served: a file in desktop/ (default holding.html). */
  holding?: string;
  /** The page after login: the home with the location notice (default), or a file in desktop/. */
  landing?: string;
  /** The Holding Statement click lands on the login page: the session ended. */
  sessionLost?: boolean;
}

const read = (rel: string) => fs.readFileSync(path.join(PROTEAN_FIXTURES, 'desktop', rel), 'utf8');
const page = (file: string): FakePage => ({ html: read(file), title: 'Welcome to Central Record Keeping Agency' });

export function proteanHost(clock: FakeClock, sc: ProteanScenario = {}): FakeHost {
  const logout = { [SEL.logout]: { goto: PROTEAN.loggedOut } };
  const toHolding = { [SEL.holdingLink]: { goto: sc.sessionLost ? PROTEAN.login : PROTEAN.holding } };
  return new FakeHost({
    pages: {
      [PROTEAN.login]: page('login.html'),
      [PROTEAN.landing]: page(sc.landing ?? 'landing-notice.html'),
      [PROTEAN.home]: page('landing.html'),
      [PROTEAN.holding]: page(sc.holding ?? 'holding.html'),
      [PROTEAN.loggedOut]: page('logged-out.html'),
    },
    clicks: {
      [PROTEAN.landing]: { [SEL.locationCancel]: { goto: PROTEAN.home }, ...toHolding, ...logout },
      [PROTEAN.home]: { ...toHolding, ...logout },
      [PROTEAN.holding]: { ...toHolding, ...logout },
    },
    redirects: {},
    // user_types: the app never asks for the saved PRAN or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/** The person signing in on Protean's page: after `afterMs` the form post takes them in. */
export function proteanPerson(clock: FakeClock, host: FakeHost, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(() => {
    if (host.currentUrl === PROTEAN.login) host.userNavigate(PROTEAN.landing);
  });
}

export function proteanLogin(id = 'protean-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'protean_cra', label: 'NPS - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
