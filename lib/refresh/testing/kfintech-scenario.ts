/**
 * KFintech's NPS site through the engine on its made-up pages and a fake host. No browser and no
 * network.
 *
 * Every page is hand-written (__fixtures__/kfintech/make-synthetic.py) in the shape of KFintech's
 * pages, with made-up values. The dashboard is mobile/dashboard.html unless a test names another
 * file. KFintech's real pages stay outside the repo; kfintech-capture.local.test.ts reads them there.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { FakeClock } from '../clock';
import { KFINTECH_SEL } from '../adapters/kfintech';
import { FakeHost, fixedSecrets, type FakePage, type Transition } from './fake-host';
import type { SecretResolver } from '../secrets';
import type { LoginTarget } from '../types';

export const KFINTECH_FIXTURES = path.join(__dirname, '../__fixtures__/kfintech');
export const SEL = KFINTECH_SEL;

const O = 'https://nps.kfintech.in';
export const KFIN = {
  login: `${O}/Login/Login`,
  otp: `${O}/LoginOTPVerify/LoginOTPVerify`,
  /** Where Verify OTP posts: KFintech draws the OTP page again there when it refuses the code. */
  otpPosted: `${O}/loginotpverify/loginotpverify/`,
  dashboard: `${O}/dashboard/dashboard/`,
  statement: `${O}/transactionstatement/holdingstatement/`,
  /** Where Logout lands: the sign-in page again. */
  loggedOut: `${O}/login/login/`,
  changePassword: `${O}/Security/ChangePassword`,
  unknown: `${O}/Error/Index`,
};

/** How the site answers the app's Login tap (fully automatic). */
export type LoginAnswer = 'otp' | 'otp_other' | 'refused' | 'wrong_captcha' | 'locked' | 'no_mobile' | 'change_password' | 'unknown';

export interface KfintechScenario {
  /** The dashboard page: a file in mobile/. */
  dashboard?: string;
  /** Where the person's own sign-in lands (user_types and autofill). */
  landing?: 'dashboard' | 'statement';
  /** With 'expired', the session is gone and the Dashboard link lands on the sign-in page. */
  session?: 'ok' | 'expired';
  /** The sign-in page itself redirects to the dashboard: a session was still open. */
  sessionOpen?: boolean;
  /** The sign-in page: a file in mobile/ (login-pan.html for the PAN form). */
  loginPage?: string;
  /** Fully automatic: the site's answer to Login, and to Verify OTP. */
  loginAnswer?: LoginAnswer;
  otpAnswer?: 'dashboard' | 'wrong';
  /** The saved login the app may fill. Unset: none, as in user_types. */
  secrets?: SecretResolver;
}

/** The OTP the auto tests type. Made up. */
export const KFIN_OTP = '357913';

const read = (rel: string) => fs.readFileSync(path.join(KFINTECH_FIXTURES, rel), 'utf8');
const LOGIN_TITLE = 'NPS KFintech | National Pension System - Subscriber Login';
const OTP_TITLE = 'NPS KFintech | OTP Verification';

/** The pages a session shows, by URL or morph key. */
export function kfintechPages(sc: KfintechScenario = {}): Record<string, FakePage> {
  const page = (file: string, title: string): FakePage => ({ html: read(`mobile/${file}`), title });
  return {
    [KFIN.login]: page(sc.loginPage ?? 'login.html', LOGIN_TITLE),
    [KFIN.loggedOut]: page('login.html', LOGIN_TITLE),
    'kfin:login-refused': page('login-refused.html', LOGIN_TITLE),
    'kfin:login-wrong-captcha': page('login-wrong-captcha.html', LOGIN_TITLE),
    'kfin:login-locked': page('login-locked.html', LOGIN_TITLE),
    'kfin:login-no-mobile': page('login-no-mobile.html', LOGIN_TITLE),
    [KFIN.otp]: page(sc.loginAnswer === 'otp_other' ? 'otp-other.html' : 'otp-sent.html', OTP_TITLE),
    'kfin:otp': page('otp.html', OTP_TITLE),
    [KFIN.otpPosted]: page('otp-wrong.html', OTP_TITLE),
    [KFIN.dashboard]: page(sc.dashboard ?? 'dashboard.html', 'Dashboard'),
    'kfin:menu': page('dashboard-menu.html', 'Dashboard'),
    [KFIN.statement]: page('statement.html', 'Holding Statement'),
    [KFIN.changePassword]: page('change-password.html', 'Change Password'),
    [KFIN.unknown]: page('unknown.html', 'Error'),
  };
}

const LOGIN_ANSWER: Record<LoginAnswer, Transition> = {
  otp: { goto: KFIN.otp },
  otp_other: { goto: KFIN.otp },
  refused: { morph: 'kfin:login-refused' },
  wrong_captcha: { morph: 'kfin:login-wrong-captcha' },
  locked: { morph: 'kfin:login-locked' },
  no_mobile: { morph: 'kfin:login-no-mobile' },
  change_password: { goto: KFIN.changePassword },
  unknown: { goto: KFIN.unknown },
};

export function kfintechHost(clock: FakeClock, sc: KfintechScenario = {}, pages: Record<string, FakePage> = kfintechPages(sc)): FakeHost {
  const answer = LOGIN_ANSWER[sc.loginAnswer ?? 'otp'];
  // Login answers only once the PRAN, password and CAPTCHA are in, as the page's own checks require.
  const login: Transition = {
    decide: (f) => ([SEL.username, SEL.password, SEL.captchaInput].every((s) => (f.get(s) ?? '') !== '') ? (answer as { goto: string } | { morph: string }) : null),
  };
  const verify: Transition = {
    decide: (f) => (f.get(SEL.otpInput) === KFIN_OTP ? { goto: sc.otpAnswer === 'wrong' ? KFIN.otpPosted : KFIN.dashboard } : null),
  };
  const loggedIn = { [SEL.profileButton]: { morph: 'kfin:menu' } as Transition, [SEL.logout]: { goto: KFIN.loggedOut } as Transition };
  return new FakeHost({
    pages,
    clicks: {
      [KFIN.login]: { [SEL.loginSubmit]: login },
      [KFIN.otp]: { [SEL.alertOk]: { morph: 'kfin:otp' }, [SEL.otpVerify]: verify },
      [KFIN.dashboard]: { ...loggedIn, [SEL.dashboardLink]: { goto: KFIN.dashboard } },
      [KFIN.statement]: { ...loggedIn, [SEL.dashboardLink]: { goto: sc.session === 'expired' ? KFIN.loggedOut : KFIN.dashboard } },
    },
    redirects: sc.sessionOpen ? { [KFIN.login]: KFIN.dashboard } : {},
    // user_types: the app never asks for the saved PRAN or password.
    secrets: sc.secrets ?? fixedSecrets({}),
    clock,
  });
}

/**
 * The person signing in on KFintech's pages: after `afterMs` the site shows the OTP page with its
 * OTP-sent alert, and a few seconds later (the person tapped OK, typed the OTP and Verify) takes
 * them in.
 */
export function kfintechPerson(clock: FakeClock, host: FakeHost, sc: KfintechScenario = {}, afterMs = 20_000): void {
  void clock.sleep(afterMs).then(async () => {
    if (host.currentUrl !== KFIN.login) return;
    host.userNavigate(KFIN.otp);
    await clock.sleep(5_000);
    if (host.currentUrl === KFIN.otp) host.userNavigate(sc.landing === 'statement' ? KFIN.statement : KFIN.dashboard);
  });
}

export function kfintechLogin(id = 'kfin-1', overrides: Partial<LoginTarget> = {}): LoginTarget {
  return { id, provider: 'kfintech', label: 'KFintech - Example', loginMode: 'user_types', memberId: 'member-1', ...overrides };
}
