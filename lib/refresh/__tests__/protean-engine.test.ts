/**
 * Protean CRA through the engine, end to end, on hand-written pages and a fake host. No browser and
 * no network: blockNetwork() fails any attempt. Made-up values only.
 */
import { proteanAdapter } from '../adapters/protean';
import { adapterRig, fills } from '../testing/adapter-rig';
import { PROTEAN, proteanHost, proteanLogin, proteanPerson, SEL, type ProteanScenario } from '../testing/protean-scenario';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import * as fs from 'fs';
import * as path from 'path';
import { parsePage } from '../testing/fixture-harness';
import { PROTEAN_FIXTURES } from '../testing/protean-scenario';

const fixture = (f: string) => fs.readFileSync(path.join(PROTEAN_FIXTURES, 'desktop', f), 'utf8');

blockNetwork();

const TIER1 = [
  { ref: 't1-uti-e', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 14197250, units: 2500, priceMicros: 56789000 },
  { ref: 't1-uti-c', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 11437020, units: 3000, priceMicros: 38123400 },
  { ref: 't1-uti-g', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 27432100, units: 10000, priceMicros: 27432100 },
];

function rig(sc: ProteanScenario = {}, person = true) {
  const r = adapterRig({ adapter: proteanAdapter, host: (c) => proteanHost(c, sc), logins: [proteanLogin()] });
  if (person) proteanPerson(r.clock, r.host);
  return r;
}

describe('Protean end to end (user_types)', () => {
  it('the person signs in; the app closes the location notice with Cancel, opens Holding Statement, reads Tier I and logs out', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([
      { runId: summary.runId, recordDate: '2026-12-05', loginId: 'protean-1', memberId: 'member-1', provider: 'protean_cra', target: 'holdings', holdings: TIER1 },
    ]);
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.locationCancel, SEL.holdingLink, SEL.logout]);
    // The app loaded no URL but the login page: every other page came from a click.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([PROTEAN.login]);
    expect(r.host.currentUrl).toBe(PROTEAN.loggedOut);
  });

  it('reads Tier I and Tier II together when both hold schemes', async () => {
    const r = rig({ holding: 'holding-two-tiers.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves[0].holdings.map((h) => h.ref)).toEqual(['t1-uti-e', 't1-uti-c', 't1-uti-g', 't2-sbi-e']);
  });

  it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
    const r = rig({}, false);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(login_timeout)', 'read:holdings=skipped(login_failed)']);
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });

  const refused = [
    'holding-sum-off.html',
    'holding-units-off.html',
    'holding-amount-total-off.html',
    'holding-value-off.html',
    'holding-blocked.html',
    'holding-transition.html',
    'holding-free-differs.html',
    'holding-amount-differs.html',
    'holding-unknown-scheme.html',
    'holding-name-tier.html',
    'holding-repeat.html',
    'holding-columns.html',
    'holding-tier2-inactive.html',
    'holding-tax-saver-rows.html',
    'holding-unknown-section.html',
    'holding-no-tier1.html',
    'holding-two-pran.html',
    'holding-zero.html',
  ];
  for (const holding of refused) {
    it(`${holding}: the whole read is refused, nothing is saved, and the app still logs out`, async () => {
      const r = rig({ holding });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      expect(r.host.clicks().at(-1)).toBe(SEL.logout);
    });
  }

  for (const landing of ['landing-other-notice.html', 'landing-two-notices.html']) {
    it(`${landing}: another notice after login stops the read; nothing on it is clicked, and Logout is not tapped under it`, async () => {
      const r = rig({ landing });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.host.clicks()).toEqual([]);
      expect(r.sink.saves).toEqual([]);
    });
  }

  it('a password change after login is a security prompt: nothing clicked', async () => {
    const r = rig({ landing: 'security.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(security_prompt)', 'read:holdings=skipped(security_prompt)']);
    expect(r.host.clicks()).toEqual([]);
  });

  it('a menu laid out differently stops the read before any menu click', async () => {
    const r = rig({ landing: 'menu-moved.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.host.clicks()).not.toContain(SEL.holdingLink);
  });

  it('a session Protean ended (Holding Statement lands on the login page): session_lost, nothing saved', async () => {
    const r = rig({ sessionLost: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.sink.saves).toEqual([]);
  });
});

describe('Protean pages', () => {
  it('tells logged-in, sign-in and other URLs apart, with or without a jsessionid', () => {
    const s = (u: string) => proteanAdapter.urlState(u);
    expect(s('https://cra.nps-proteantech.in/CRA/')).toBe('pre_login');
    expect(s('https://cra.nps-proteantech.in/CRA')).toBe('pre_login');
    expect(s('https://cra.nps-proteantech.in/CRA/LogonPwd.do;jsessionid=X1')).toBe('pre_login');
    expect(s('https://cra.nps-proteantech.in/CRA/Log-Off.do?ID=X')).toBe('pre_login');
    expect(s('https://cra.nps-proteantech.in/CRA/LogonPwdSuccess.do')).toBe('post_login');
    expect(s('https://cra.nps-proteantech.in/CRA/LogonHome.do?ID=X&getName=Y')).toBe('post_login');
    expect(s('https://cra.nps-proteantech.in/CRA/SOTAccountDetails.do?ID=X')).toBe('post_login');
    expect(s('https://cra.nps-proteantech.in/CRA/ChangePassword.do')).toBe('unknown');
    expect(s('https://enps.nsdl.com/eNPS/')).toBe('unknown');
    expect(s('http://cra.nps-proteantech.in/CRA/LogonHome.do')).toBe('unknown');
  });

  it('closes the location notice with Cancel only, and the Cancel click lets only that notice through', () => {
    const p = parsePage(PROTEAN.landing, fixture('landing-notice.html'));
    const a = proteanAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, p, proteanAdapter.classify(p));
    expect(a).toMatchObject({ type: 'click', selector: SEL.locationCancel });
    const own = (a as { blockers?: readonly string[] }).blockers ?? [];
    expect(own.length).toBeGreaterThan(0);
    expect(own.some((b) => p.doc.querySelector(b))).toBe(false);
    expect(proteanAdapter.blockers.some((b) => p.doc.querySelector(b))).toBe(true);
    expect(proteanAdapter.logout!(p, proteanAdapter.classify(p))).toBeNull();
  });

  it('describes the login form (never filled in user_types) and no OTP field', () => {
    const p = parsePage(PROTEAN.login, fixture('login.html'));
    const c = proteanAdapter.classify(p);
    expect(proteanAdapter.loginForm(p, c)).toEqual({
      username: SEL.username,
      password: SEL.password,
      submit: SEL.loginSubmit,
      captcha: { input: SEL.captchaInput, image: SEL.captchaImage, length: 4 },
    });
    expect(proteanAdapter.otpForm(p, c)).toBeNull();
    expect(proteanAdapter.recoverUrl('desktop')).toBeNull();
  });
});
