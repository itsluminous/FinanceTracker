/**
 * KFintech's NPS site through the engine, end to end, on hand-written pages in the shape of
 * KFintech's (made-up schemes and amounts, __fixtures__/kfintech) and a fake host. No browser and no
 * network: blockNetwork() fails any attempt. The real pages are checked by
 * kfintech-capture.local.test.ts, outside git.
 */
import { allowedDiffPaise, kfintechAdapter, parseAmount, parseDecimal, readDashboard, schemeKey } from '../adapters/kfintech';
import { blocksNextRun } from '../attempts';
import { adapterRig, fills } from '../testing/adapter-rig';
import { fixedSecrets } from '../testing/fake-host';
import { loadFixtureSet, parsePage } from '../testing/fixture-harness';
import { KFIN, KFIN_OTP, KFINTECH_FIXTURES, kfintechHost, kfintechLogin, kfintechPerson, SEL, type KfintechScenario } from '../testing/kfintech-scenario';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import type { Answer } from '../testing/scenario';
import { offeredLoginModes, providerById, type ProviderEntry } from '@/lib/providers/registry';

blockNetwork();

/** What mobile/dashboard.html holds (made up): three Tier I schemes of one fund. */
const HOLDINGS = [
  { ref: 't1-sbi-e', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 6281472, units: 1200, priceMicros: 52345600 },
  { ref: 't1-sbi-c', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 3288888, units: 800, priceMicros: 41111100 },
  { ref: 't1-sbi-g', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 4983330, units: 1500, priceMicros: 33222200 },
];

/** Made-up values only. Each login's vault holds these. */
const VAULT = { username: 'made-up-pran', password: 'made-up-pass' };
const SAVED = fixedSecrets({ 'kfin-1': VAULT });
const CAPTCHA = 'AB12CD';

type Mode = 'user_types' | 'autofill' | 'auto';
function rig(sc: KfintechScenario = {}, opts: { person?: boolean; mode?: Mode; answers?: Answer[] } = {}) {
  const mode = opts.mode ?? 'user_types';
  const login = kfintechLogin('kfin-1', { loginMode: mode });
  const r = adapterRig({ adapter: kfintechAdapter, host: (c) => kfintechHost(c, { secrets: mode === 'user_types' ? undefined : SAVED, ...sc }), logins: [login], answers: opts.answers });
  if (opts.person ?? mode !== 'auto') kfintechPerson(r.clock, r.host, sc);
  return r;
}

/** The selectors clicked on any of `urls`, in order. */
const clicksOn = (r: ReturnType<typeof rig>, ...urls: string[]) => r.host.log.filter((a) => a.op === 'click' && urls.includes((a as { url: string }).url)).map((a) => (a as { selector: string }).selector);

/** Nothing the vault holds reached the log, the events or what was saved. */
function noSecretLeaked(r: ReturnType<typeof rig>): void {
  for (const where of [r.host.log, r.events, r.sink.saves]) {
    const text = JSON.stringify(where);
    for (const v of [VAULT.username, VAULT.password, CAPTCHA, KFIN_OTP]) expect(text).not.toContain(v);
  }
}

describe('KFintech in the registry', () => {
  it('is an NPS reader only, offers every login mode, and needs a CAPTCHA and an OTP', () => {
    const entry = providerById('kfintech') as ProviderEntry;
    expect(entry.reader).toBe('ported');
    expect(entry.categories).toEqual(['nps']);
    expect(entry.origins).toEqual(['https://nps.kfintech.in']);
    expect(entry.loginUrl).toBe(KFIN.login);
    expect(entry.needs).toEqual(['otp', 'captcha']);
    expect(offeredLoginModes(entry)).toEqual(['user_types', 'autofill', 'auto']);
    expect(entry.secretFields.map((f) => [f.field, f.label])).toEqual([
      ['username', 'providers.field.pran'],
      ['password', 'providers.field.password'],
    ]);
    // One CAPTCHA try per run: a wrong one ends the login, and the password is never sent twice.
    expect(entry.maxCaptchaAttempts).toBe(1);
    expect(kfintechAdapter.handsOverAfterFill).toBe(true);
  });
});

describe('KFintech, I type the login (user_types)', () => {
  it('the person signs in on the page; the app fills and taps nothing there, reads Tier I and logs out through the profile menu', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([
      { runId: summary.runId, recordDate: '2026-12-05', loginId: 'kfin-1', memberId: 'member-1', provider: 'kfintech', target: 'holdings', holdings: HOLDINGS },
    ]);
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.profileButton, SEL.logout]);
    expect(r.host.currentUrl).toBe(KFIN.loggedOut);
    // Nothing was read before the URL said logged in, and the app loaded no URL but the sign-in page.
    const firstSnap = r.host.log.find((a) => a.op === 'snapshot') as { url: string };
    expect(firstSnap.url).toBe(KFIN.dashboard);
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([KFIN.login]);
  });

  it('a sign-in that lands on the holding statement: the app taps the menu\'s Dashboard once, then reads', async () => {
    const r = rig({ landing: 'statement' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves[0].holdings).toEqual(HOLDINGS);
    expect(r.host.clicks()).toEqual([SEL.dashboardLink, SEL.profileButton, SEL.logout]);
  });

  it('a dashboard without its tier tabs: the app taps Dashboard once, not again on the dashboard itself, and reads nothing', async () => {
    const r = rig({ landing: 'statement', dashboard: 'statement.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.host.clicks().filter((s) => s === SEL.dashboardLink)).toEqual([SEL.dashboardLink]);
    expect(r.sink.saves).toEqual([]);
  });

  it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
    const r = rig({}, { person: false });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(login_timeout)', 'read:holdings=skipped(login_failed)']);
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
    expect(r.host.log.some((a) => a.op === 'snapshot')).toBe(false);
  });

  it('a session still open (the sign-in page goes straight to the dashboard): session_open, nothing read', async () => {
    const r = rig({ sessionOpen: true }, { person: false });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(session_open)');
    expect(r.sink.saves).toEqual([]);
  });

  it('a session KFintech ended (Dashboard lands on the sign-in page): session_lost, nothing saved', async () => {
    const r = rig({ landing: 'statement', session: 'expired' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.sink.saves).toEqual([]);
  });

  it('reads both tiers when Tier II is active', async () => {
    const r = rig({ dashboard: 'dashboard-two-tiers.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves[0].holdings).toEqual([...HOLDINGS, { ref: 't2-lic-e', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 255000, units: 100, priceMicros: 25500000 }]);
  });

  it.each([
    ['a value that is not units times NAV', 'dashboard-value-off.html'],
    ['schemes that do not add up to the Total row', 'dashboard-sum-off.html'],
    ['a Total row that is not the summary\'s Current Valuation', 'dashboard-metrics-off.html'],
    ['no summary to check the total against', 'dashboard-no-metrics.html'],
    ['a total of 0', 'dashboard-zero.html'],
    ['a scheme name it does not know', 'dashboard-unknown-scheme.html'],
    ['a scheme twice', 'dashboard-repeat.html'],
    ['a Tier II scheme in the Tier I table', 'dashboard-name-tier.html'],
    ['a number that does not read', 'dashboard-bad-number.html'],
    ['columns in another order', 'dashboard-columns.html'],
    ['a Tier II tab it does not know', 'dashboard-tier2-unknown.html'],
  ])('refuses the whole read on %s: layout_changed, nothing saved', async (_name, dashboard) => {
    const r = rig({ dashboard });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
  });

  it.each([['the FATCA popup', 'dashboard-popup.html'], ['the e-CAS popup', 'dashboard-cas-popup.html']])(
    '%s open on the dashboard stops the read; nothing on it is tapped and Logout is not tapped under it',
    async (_name, dashboard) => {
      const r = rig({ dashboard });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      expect(r.host.clicks()).toEqual([]);
    },
  );

  it('the password-expiry popup on the dashboard is a security prompt: nothing tapped', async () => {
    const r = rig({ dashboard: 'dashboard-password-expiry.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(security_prompt)', 'read:holdings=skipped(security_prompt)']);
    expect(r.host.clicks()).toEqual([]);
  });
});

describe('KFintech, Fill my login and I tap Login (autofill)', () => {
  it('types the saved PRAN and password once and taps nothing; the person does the CAPTCHA, Login, the OTP alert, the OTP and Verify', async () => {
    const r = rig({}, { mode: 'autofill' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(clicksOn(r, KFIN.login, KFIN.otp)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.sink.saves[0].holdings).toEqual(HOLDINGS);
    noSecretLeaked(r);
  });

  it('a PAN sign-in form (the page remembered PAN): the app types nothing and the person signs in', async () => {
    const r = rig({ loginPage: 'login-pan.html' }, { mode: 'autofill' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([]);
  });
});

describe('KFintech, fully automatic (auto)', () => {
  const answers: Answer[] = [{ value: CAPTCHA }, { value: KFIN_OTP }];

  it('types the PRAN, password and CAPTCHA, taps Login, OK on the OTP-sent alert and Verify, asks the CAPTCHA and the OTP in the app, and reads', async () => {
    const r = rig({}, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.events.find((e) => e.type === 'login_mode')).toMatchObject({ requested: 'auto', used: 'auto' });
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    // The CAPTCHA's picture is copied from the page into the app.
    expect(r.prompter.requests[0].image).toBeDefined();
    expect(fills(r.host)).toEqual([SEL.username, SEL.password, SEL.captchaInput, SEL.otpInput]);
    expect(clicksOn(r, KFIN.login, KFIN.otp)).toEqual([SEL.loginSubmit, SEL.alertOk, SEL.otpVerify]);
    expect(r.sink.saves[0].holdings).toEqual(HOLDINGS);
    noSecretLeaked(r);
  });

  it('an alert on the OTP page that does not say the OTP was sent: nothing tapped on it, the OTP never asked, login_unconfirmed', async () => {
    const r = rig({ loginAnswer: 'otp_other' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(clicksOn(r, KFIN.login, KFIN.otp)).toEqual([SEL.loginSubmit]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
    expect(blocksNextRun('login_unconfirmed')).toBe(true);
  });

  it('KFintech refuses the PRAN or password: login_rejected, Login tapped once, nothing typed again, the alert left alone', async () => {
    const r = rig({ loginAnswer: 'refused' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_rejected)');
    expect(clicksOn(r, KFIN.login)).toEqual([SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password, SEL.captchaInput]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
  });

  it('a wrong CAPTCHA: captcha_wrong, asked once, the password never sent again', async () => {
    const r = rig({ loginAnswer: 'wrong_captcha' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(captcha_wrong)');
    expect(clicksOn(r, KFIN.login)).toEqual([SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password, SEL.captchaInput]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
  });

  it('a locked login: locked, nothing tapped again', async () => {
    const r = rig({ loginAnswer: 'locked' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(locked)');
    expect(clicksOn(r, KFIN.login)).toEqual([SEL.loginSubmit]);
  });

  it('an alert it does not know after Login (no mobile number mapped): login_unconfirmed, nothing tapped on it', async () => {
    const r = rig({ loginAnswer: 'no_mobile' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(clicksOn(r, KFIN.login)).toEqual([SEL.loginSubmit]);
  });

  it('an expired password (KFintech loads Change Password): security_prompt, nothing tapped there', async () => {
    const r = rig({ loginAnswer: 'change_password' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(security_prompt)');
    expect(clicksOn(r, KFIN.changePassword)).toEqual([]);
  });

  it('a page it does not know after Login: login_unconfirmed, no second tap', async () => {
    const r = rig({ loginAnswer: 'unknown' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(clicksOn(r, KFIN.login)).toEqual([SEL.loginSubmit]);
  });

  it('a wrong OTP (the OTP page again, with its alert): otp_wrong, Verify tapped once, the OTP asked once', async () => {
    const r = rig({ otpAnswer: 'wrong' }, { mode: 'auto', answers: [...answers, { value: KFIN_OTP }] });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(otp_wrong)');
    expect(clicksOn(r, KFIN.otp)).toEqual([SEL.alertOk, SEL.otpVerify]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    expect(r.sink.saves).toEqual([]);
  });

  it('a PAN sign-in form: layout_changed before anything is typed', async () => {
    const r = rig({ loginPage: 'login-pan.html' }, { mode: 'auto', answers });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
  });
});

describe('KFintech adapter details', () => {
  const set = loadFixtureSet(KFINTECH_FIXTURES);
  const page = (file: string, url?: string) => {
    const f = set.fixtures.find((x) => x.file === `mobile/${file}`)!;
    return parsePage(url ?? f.url, f.html, f.title);
  };

  it('reads amounts in Indian grouping, and units and NAVs with their decimals', () => {
    expect(parseAmount('1,45,536.90')).toBe(145536.9);
    expect(parseAmount('\u20b9 9,99,999.99')).toBe(999999.99);
    expect(parseAmount('0.00')).toBe(0);
    for (const bad of ['', '-1,000', '1,0000', '1,000,', 'NA', '1 000', '12.345']) expect(parseAmount(bad)).toBeNaN();
    expect(parseDecimal('52.3456')).toEqual({ value: 52.3456, decimals: 4 });
    expect(parseDecimal('1200.0000')).toEqual({ value: 1200, decimals: 4 });
    expect(parseDecimal('52.34.56')).toBeNull();
    // Units and NAV to 4 decimals: half a step of each through the product, and half a paisa (6.76, rounded up).
    expect(allowedDiffPaise({ value: 1200, decimals: 4 }, { value: 52.3456, decimals: 4 })).toBe(7);
  });

  it('knows a scheme by its fund and asset class, from the name KFintech shows', () => {
    expect(schemeKey('NPS TRUST- A/C SBI PENSION FUNDS PRIVATE LIMITED SCHEME E - TIER I POP')).toBe('sbi-e');
    expect(schemeKey('NPS TRUST- A/C UTI RETIREMENT SOLUTIONS LIMITED SCHEME G - TIER II POP')).toBe('uti-g');
    expect(schemeKey('NPS TRUST- A/C MADE UP PENSION FUND LIMITED SCHEME C - TIER I POP')).toBeNull();
    expect(schemeKey('NPS TRUST- A/C SBI PENSION FUNDS PRIVATE LIMITED')).toBeNull();
  });

  it('tells sign-in, logged-in, security and other KFintech URLs apart', () => {
    for (const u of [KFIN.login, KFIN.loggedOut, KFIN.otp, KFIN.otpPosted]) expect(kfintechAdapter.urlState(u)).toBe('pre_login');
    for (const u of [KFIN.dashboard, KFIN.statement, 'https://nps.kfintech.in/Dashboard/Dashboard']) expect(kfintechAdapter.urlState(u)).toBe('post_login');
    expect(kfintechAdapter.urlState(KFIN.changePassword)).toBe('security_prompt');
    expect(kfintechAdapter.urlState('https://nps.kfintech.in/security/changepassword/')).toBe('security_prompt');
    // The voluntary Change Password in the profile menu is a logged-in page the reader never opens.
    expect(kfintechAdapter.urlState('https://nps.kfintech.in/security/changepasswordafterlogin/')).toBe('unknown');
    for (const u of ['http://nps.kfintech.in/dashboard/dashboard/', 'https://nps.kfintech.com/dashboard/dashboard/', 'https://nps.kfintech.in/login/logout', KFIN.unknown, 'not a url']) {
      expect(kfintechAdapter.urlState(u)).toBe('unknown');
    }
  });

  it('describes the PRAN form with its CAPTCHA, and refuses the PAN form', () => {
    const p = page('login.html');
    expect(kfintechAdapter.loginForm(p, kfintechAdapter.classify(p))).toEqual({
      username: SEL.username,
      password: SEL.password,
      submit: SEL.loginSubmit,
      captcha: { input: SEL.captchaInput, image: SEL.captchaImage },
    });
    for (const sel of [SEL.username, SEL.password, SEL.loginSubmit, SEL.captchaInput, SEL.captchaImage]) expect(p.doc.querySelectorAll(sel)).toHaveLength(1);
    const pan = page('login-pan.html');
    expect(kfintechAdapter.loginForm(pan, kfintechAdapter.classify(pan))).toBeNull();
  });

  it('taps OK only on the alert that says the OTP was sent, and lets only that alert through for the tap', () => {
    const sent = page('otp-sent.html');
    const next = kfintechAdapter.next({ kind: 'login', mode: 'auto' }, sent, kfintechAdapter.classify(sent));
    expect(next).toMatchObject({ type: 'click', selector: SEL.alertOk, label: 'OK' });
    const own = (next as { blockers?: readonly string[] }).blockers ?? [];
    expect(own.length).toBeGreaterThan(0);
    const blocks = (list: readonly string[], doc: Document) => list.some((b) => doc.querySelector(b) !== null);
    expect(blocks(kfintechAdapter.blockers, sent.doc)).toBe(true);
    expect(blocks(own, sent.doc)).toBe(false);
    // In the person's own sign-in the alert is theirs: the app taps nothing on it.
    for (const mode of ['user_types', 'autofill'] as const) {
      expect(kfintechAdapter.next({ kind: 'login', mode }, sent, kfintechAdapter.classify(sent))).toEqual({ type: 'needs_user', kind: 'login' });
    }
    // While it shows, the OTP form is not offered; once it is gone, the OTP is asked.
    expect(kfintechAdapter.otpForm(sent, kfintechAdapter.classify(sent))).toBeNull();
    const otp = page('otp.html');
    expect(kfintechAdapter.next({ kind: 'login', mode: 'auto' }, otp, kfintechAdapter.classify(otp))).toEqual({ type: 'needs_user', kind: 'otp' });
    expect(kfintechAdapter.otpForm(otp, kfintechAdapter.classify(otp))).toEqual({ input: SEL.otpInput, submit: SEL.otpVerify });
    expect(blocks(kfintechAdapter.blockers, otp.doc)).toBe(false);
    // Another alert there is left alone.
    const other = page('otp-other.html');
    expect(kfintechAdapter.next({ kind: 'login', mode: 'auto' }, other, kfintechAdapter.classify(other))).toEqual({ type: 'blocked', reason: 'unknown_page' });
  });

  it('logs out by the profile menu: the menu button, then its Logout, never under a popup', () => {
    const at = (file: string) => {
      const p = page(file);
      return kfintechAdapter.logout!(p, kfintechAdapter.classify(p));
    };
    expect(at('dashboard.html')).toEqual({ type: 'click', selector: SEL.profileButton, label: 'Profile menu' });
    expect(at('dashboard-menu.html')).toEqual({ type: 'click', selector: SEL.logout, label: 'Logout' });
    expect(at('statement.html')).toEqual({ type: 'click', selector: SEL.profileButton, label: 'Profile menu' });
    expect(at('dashboard-popup.html')).toBeNull();
    expect(at('login.html')).toBeNull();
    // The menu's Logout matches only while the menu is open.
    expect(page('dashboard.html').doc.querySelectorAll(SEL.logout)).toHaveLength(0);
    expect(page('dashboard-menu.html').doc.querySelectorAll(SEL.logout)).toHaveLength(1);
  });

  it('reads the dashboard\'s Tier I table, and refuses it while a popup is open', () => {
    expect(readDashboard(page('dashboard.html').doc)).toEqual(HOLDINGS);
    expect(readDashboard(page('dashboard-menu.html').doc)).toEqual(HOLDINGS);
    const popup = page('dashboard-popup.html');
    expect(kfintechAdapter.extractHoldings(popup, { kind: 'holdings' })[0].valuePaise).toBeNaN();
    expect(kfintechAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, popup, kfintechAdapter.classify(popup))).toEqual({ type: 'blocked', reason: 'unknown_page' });
  });

  it('the chat widget on every logged-in page is not a popup: it blocks nothing', () => {
    const p = page('dashboard.html');
    expect(kfintechAdapter.blockers.some((b) => p.doc.querySelector(b) !== null)).toBe(false);
    expect(kfintechAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, p, kfintechAdapter.classify(p))).toEqual({ type: 'ready' });
  });
});
