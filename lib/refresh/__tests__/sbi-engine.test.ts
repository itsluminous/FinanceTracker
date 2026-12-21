/**
 * SBI (YONO on the web) through the engine, end to end, on hand-written pages in the shape of
 * SBI's (synthetic/: one visit, every amount and count 0; desktop/: the open sections with made-up
 * rows) and a fake host. No browser and no network: blockNetwork() fails any attempt. SBI's real
 * pages are not in git; sbi-capture.local.test.ts runs these checks on them on kupraki's machine.
 */
import { lastFour, parseSbiAmount, parseSbiDate, readSection, sbiAdapter as adapter } from '../adapters/sbi';
import { adapterRig, fills } from '../testing/adapter-rig';
import { loadFixtureSet, parsePage } from '../testing/fixture-harness';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { DEPOSIT_HEADER, SBI, SBI_FIXTURES, sbiHost, sbiLogin, sbiPerson, SEL, TXN_HEADER, type SbiScenario } from '../testing/sbi-scenario';

blockNetwork();

const BALANCES = [
  { ref: '4321', kind: 'savings', label: 'Savings', valuePaise: 21050025 },
  { ref: '8765', kind: 'current', label: 'Current', valuePaise: 150000 },
];
const DEPOSITS = [{ ref: 'fd-1111', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 10000000, maturityDate: '2027-03-31' }];
const LOGOUT = [SEL.menu, SEL.menuLogout, SEL.logoutYes, SEL.feedbackSkip];

function sbiRig(sc: SbiScenario = {}, person = true) {
  const r = adapterRig({ adapter, host: (c) => sbiHost(c, sc), logins: [sbiLogin()] });
  if (person) sbiPerson(r.clock, r.host, sc);
  return r;
}

describe('SBI end to end (user_types)', () => {
  it('the person signs in on SBI\'s page; the app fills nothing, opens each section, saves only the primary holder\'s accounts and logs out', async () => {
    const r = sbiRig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => [s.target, s.holdings])).toEqual([
      ['balances', BALANCES],
      ['deposits', DEPOSITS],
    ]);
    expect(r.sink.saves.every((s) => s.memberId === 'member-1' && s.provider === 'sbi')).toBe(true);
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.viewAll, TXN_HEADER, DEPOSIT_HEADER, ...LOGOUT]);
    expect(r.host.currentUrl).toBe(SBI.loggedOut);
    // The app loaded no URL but SBI's own start page, and read nothing before the URL said logged in.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([SBI.start]);
    const firstSnap = r.host.log.find((a) => a.op === 'snapshot') as { url: string };
    expect(firstSnap.url).toBe(SBI.home);
  });

  it('a sign-in that lands on the one-view page: no View All Accounts click', async () => {
    const r = sbiRig({ landing: 'oneView' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.host.clicks()).toEqual([TXN_HEADER, DEPOSIT_HEADER, ...LOGOUT]);
  });

  it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
    const r = sbiRig({}, false);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_timeout)');
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });

  it.each([
    ['the page whose amounts and counts read 0', 'synthetic/one-view-txn.html'],
    ['rows that do not add up to the header total', 'desktop/one-view-txn-mismatch.html'],
    ['a row count that is not the header count', 'desktop/one-view-txn-count.html'],
    ['an account type the reader does not know', 'desktop/one-view-txn-unknown-type.html'],
    ['an ownership the reader does not know', 'desktop/one-view-txn-unknown-owner.html'],
    ['two savings accounts of the person with the same last 4 digits', 'desktop/one-view-txn-duplicate.html'],
  ])('refuses the balances on %s: layout_changed, the deposits still read', async (_name, txn) => {
    const r = sbiRig({ txn });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=failed(layout_changed)', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => s.target)).toEqual(['deposits']);
  });

  it.each([
    ['a deposit whose maturity date does not read', 'desktop/one-view-deposits-bad-date.html'],
    ['a deposit type the reader does not know', 'desktop/one-view-deposits-recurring.html'],
  ])('refuses the deposits on %s', async (_name, deposits) => {
    const r = sbiRig({ deposits });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=failed(layout_changed)']);
    expect(r.sink.saves.map((s) => s.target)).toEqual(['balances']);
  });

  it('an empty Deposits section reads as no deposits (the sink saves nothing for an empty list)', async () => {
    const r = sbiRig({ deposits: 'desktop/one-view-deposits-empty.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => [s.target, s.holdings.length])).toEqual([['balances', 2], ['deposits', 0]]);
  });

  it('a dialog over the open section stops the read; nothing on it is clicked', async () => {
    const r = sbiRig({ txn: 'desktop/one-view-txn-dialog.html' });
    const summary = await r.run();
    expect(stepCodes(summary)[1]).toBe('read:balances=failed(layout_changed)');
    expect(r.host.clicks()).not.toContain('div.dialogue-container button');
  });

  it('a logout that cannot find the menu\'s Logout ends quietly: the reads stay done', async () => {
    const r = sbiRig({ menuBroken: true });
    const summary = await r.run();
    expect(summary.status).toBe('done');
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
  });
});

describe('SBI adapter details', () => {
  const set = loadFixtureSet(SBI_FIXTURES);
  const page = (file: string) => {
    const f = set.fixtures.find((x) => x.file === file)!;
    return parsePage(f.url, f.html, f.title);
  };
  const next = (file: string, target: 'balances' | 'deposits' = 'balances') => {
    const p = page(file);
    return adapter.next({ kind: 'read', target: { kind: target } }, p, adapter.classify(p));
  };

  it('reads amounts in Indian grouping only', () => {
    expect(parseSbiAmount('\u20b92,10,500.25')).toBe(210500.25);
    expect(parseSbiAmount('\u20b9 12,34,56,789')).toBe(123456789);
    expect(parseSbiAmount('-\u20b91,500.00')).toBe(-1500);
    expect(parseSbiAmount('\u20b9-1,500.00')).toBe(-1500);
    expect(parseSbiAmount('\u20b90.00')).toBe(0);
    expect(parseSbiAmount('\u20b91,000')).toBe(1000);
    expect(parseSbiAmount('\u20b9100')).toBe(100);
    for (const bad of ['', '\u20b9', '-\u20b9-1.00', '$100.00', '1,0000', ',100', 'NA', '100.123', '\u20b9XXXX.xx', '12,34', '1,234,567', '1.2.3', '123,45,678', '1,00']) expect(parseSbiAmount(bad)).toBeNaN();
  });

  it('reads dates and last 4 digits, and nothing else', () => {
    expect(parseSbiDate('31-03-2027')).toBe('2027-03-31');
    for (const bad of ['', '31-02-2027', '31/03/2027', '2027-03-31', '1-03-2027']) expect(parseSbiDate(bad)).toBe('');
    expect(lastFour('XXXXXXX4321')).toBe('4321');
    expect(lastFour('12345674321')).toBe('4321'); // pf-made-up
    expect(lastFour('XXXX')).toBe('');
    expect(lastFour('XXXX43A1')).toBe('');
  });

  it('keeps a JOIN row in the sum but leaves it out of the holdings', () => {
    const rows = readSection(page('desktop/one-view-txn.html').doc, 'balances')!;
    expect(rows.map((r) => [r.last4, r.primary])).toEqual([['4321', true], ['8765', true], ['5555', false]]);
  });

  it('reads an overdrawn current account below 0', () => {
    expect(adapter.extractHoldings(page('desktop/one-view-txn-overdrawn.html'), { kind: 'balances' })[1].valuePaise).toBe(-150000);
  });

  it('opens the closed section for each target, waits while SBI loads, and is ready once it is open', () => {
    expect(next('synthetic/landing.html')).toEqual({ type: 'click', selector: SEL.viewAll, label: 'View all accounts' });
    expect(next('synthetic/mobile-landing.html')).toEqual({ type: 'click', selector: SEL.viewAll, label: 'View all accounts' });
    expect(next('synthetic/one-view.html')).toEqual({ type: 'click', selector: TXN_HEADER, label: 'Transaction accounts' });
    expect(next('synthetic/one-view.html', 'deposits')).toEqual({ type: 'click', selector: DEPOSIT_HEADER, label: 'Deposits' });
    expect(next('synthetic/one-view-txn.html')).toEqual({ type: 'ready' });
    expect(next('synthetic/one-view-txn.html', 'deposits')).toEqual({ type: 'click', selector: DEPOSIT_HEADER, label: 'Deposits' });
    expect(next('synthetic/one-view-deposits.html', 'deposits')).toEqual({ type: 'ready' });
    expect(next('synthetic/mobile-one-view-deposits.html', 'deposits')).toEqual({ type: 'ready' });
    expect(next('desktop/one-view-txn-loading.html')).toMatchObject({ type: 'waitFor', condition: { kind: 'selector' } });
    expect(next('synthetic/logout-confirm.html')).toEqual({ type: 'blocked', reason: 'unknown_page' });
  });

  it('the wait for loading ends once the spinner is gone', () => {
    const w = next('desktop/one-view-txn-loading.html') as { condition: { selector: string } };
    expect(page('desktop/one-view-txn-loading.html').doc.querySelector(w.condition.selector)).toBeNull();
    expect(page('desktop/one-view-txn.html').doc.querySelector(w.condition.selector)).not.toBeNull();
  });

  it('tells logged-in, sign-in and other URLs apart', () => {
    expect(adapter.urlState(SBI.start)).toBe('pre_login');
    expect(adapter.urlState(SBI.login)).toBe('pre_login');
    expect(adapter.urlState(SBI.home)).toBe('post_login');
    expect(adapter.urlState(SBI.oneView)).toBe('post_login');
    expect(adapter.urlState('http://yonoretail.sbi.bank.in/home/landingPage/homePage')).toBe('unknown');
    expect(adapter.urlState('https://api.onlineyono.sbi.bank.in/home/landingPage/homePage')).toBe('unknown');
    expect(adapter.urlState('https://yonoretail.sbi.bank.in/home/payments')).toBe('unknown');
    expect(adapter.urlState('not a url')).toBe('unknown');
  });

  it('logs out through the phone menu, the confirmation and the feedback popup, each click letting only its own dialog through', () => {
    const at = (file: string) => {
      const p = page(file);
      return adapter.logout!(p, adapter.classify(p));
    };
    expect(at('synthetic/one-view-deposits.html')).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
    expect(at('synthetic/landing.html')).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
    const menu = at('desktop/menu-open.html')!;
    const confirm = at('synthetic/logout-confirm.html')!;
    const feedback = at('synthetic/logout-feedback.html')!;
    expect([menu, confirm, feedback].map((a) => a.type === 'click' && a.selector)).toEqual([SEL.menuLogout, SEL.logoutYes, SEL.feedbackSkip]);
    // Each click's own blockers let its dialog through and still block any other.
    const allowed = (a: typeof menu, file: string) => a.type === 'click' && !a.blockers!.some((b) => page(file).doc.querySelector(b));
    expect(allowed(menu, 'desktop/menu-open.html')).toBe(true);
    expect(allowed(confirm, 'synthetic/logout-confirm.html')).toBe(true);
    expect(allowed(feedback, 'synthetic/logout-feedback.html')).toBe(true);
    expect(allowed(confirm, 'desktop/menu-open.html')).toBe(false);
    expect(allowed(menu, 'desktop/one-view-txn-dialog.html')).toBe(false);
    // Nothing under another dialog, and nothing on a page that is not logged in.
    expect(at('desktop/one-view-txn-dialog.html')).toBeNull();
    expect(at('synthetic/login.html')).toBeNull();
    expect(adapter.maxLogoutClicks).toBe(4);
  });

  it('blocks every action while a dialog or the menu shows, and only then', () => {
    const shows = (file: string) => adapter.blockers.some((b) => page(file).doc.querySelector(b) !== null);
    for (const f of ['desktop/one-view-txn-dialog.html', 'desktop/menu-open.html', 'synthetic/logout-confirm.html', 'synthetic/logout-feedback.html']) expect(shows(f)).toBe(true);
    for (const f of ['synthetic/landing.html', 'synthetic/one-view.html', 'synthetic/one-view-txn.html', 'desktop/one-view-txn.html']) expect(shows(f)).toBe(false);
  });

  it('describes the username, password and CAPTCHA, and the OTP as six one-digit boxes and Proceed', () => {
    const p = page('synthetic/login.html');
    expect(adapter.maxLoginMode).toBe('auto');
    expect(adapter.loginForm(p, adapter.classify(p))).toEqual({ username: SEL.username, password: SEL.password, submit: SEL.loginSubmit, captcha: { input: SEL.captchaInput, image: SEL.captchaImage } });
    const otp = page('synthetic/login-otp.html');
    const form = adapter.otpForm(otp, adapter.classify(otp));
    expect(form?.submit).toBe(SEL.otpProceed);
    const all = Array.from(otp.doc.querySelectorAll(`${SEL.otpDialog} ${SEL.otpBox}`));
    expect(all).toHaveLength(6);
    form?.boxes?.forEach((b, i) => expect(otp.doc.querySelector(b)).toBe(all[i]));
    expect(form?.boxes).toHaveLength(6);
  });
});
