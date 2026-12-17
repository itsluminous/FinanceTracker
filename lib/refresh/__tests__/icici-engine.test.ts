/**
 * ICICI (retail net banking) through the engine, end to end, on the hand-written pages in
 * __fixtures__/icici (synthetic/: one visit, every amount and count 0; desktop/: the shown balances
 * and the Fixed Deposits list with made-up rows) and a fake host. No browser and no network:
 * blockNetwork() fails any attempt. ICICI's own pages are checked by icici-capture.local.test.ts,
 * on kupraki's machine only.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Goal } from '../adapter';
import { iciciAdapter as adapter, lastFour, parseIciciAmount, parseIciciDate } from '../adapters/icici';
import { adapterRig, fills } from '../testing/adapter-rig';
import { parsePage } from '../testing/fixture-harness';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { ICICI, ICICI_FIXTURES, iciciHost, iciciLogin, iciciPerson, SEL, type IciciScenario } from '../testing/icici-scenario';

blockNetwork();

const BALANCES = [
  { ref: '4321', kind: 'savings', label: 'Savings', valuePaise: 21050025 },
  { ref: '8765', kind: 'current', label: 'Current', valuePaise: 150000 },
];
const DEPOSITS = [
  { ref: 'fd-1111', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 10000000, maturityDate: '2027-03-31' },
  { ref: 'fd-2222', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 5000000, maturityDate: '2028-06-15' },
  { ref: 'fd-3333', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 2500000, maturityDate: '2029-01-05' },
];
const TO_DEPOSITS = [SEL.menu, SEL.menuDeposits, SEL.menuFixedDeposits];
const LOGOUT = [SEL.menu, SEL.menuLogout, SEL.feedbackSkip];

function iciciRig(sc: IciciScenario = {}, person = true) {
  const r = adapterRig({ adapter, host: (c) => iciciHost(c, sc), logins: [iciciLogin()] });
  if (person) iciciPerson(r.clock, r.host);
  return r;
}

describe('ICICI end to end (user_types)', () => {
  it('the person signs in on ICICI\'s page; the app fills nothing, shows the balances, opens Fixed Deposits, saves both and logs out', async () => {
    const r = iciciRig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => [s.target, s.holdings])).toEqual([
      ['balances', BALANCES],
      ['deposits', DEPOSITS],
    ]);
    expect(r.sink.saves.every((s) => s.memberId === 'member-1' && s.provider === 'icici')).toBe(true);
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.eye, ...TO_DEPOSITS, ...LOGOUT]);
    expect(r.host.currentUrl).toBe(ICICI.loggedOut);
    // The app loaded no URL but ICICI's own start page, and read nothing before the URL said logged in.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([ICICI.start]);
    const firstSnap = r.host.log.find((a) => a.op === 'snapshot') as { url: string };
    expect(firstSnap.url).toBe(ICICI.overview);
  });

  it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
    const r = iciciRig({}, false);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_timeout)');
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });

  it.each([
    ['the page whose amounts read 0', 'synthetic/landing-balances-shown.html', [{ ref: '0000', kind: 'savings', label: 'Savings', valuePaise: 0 }]],
    ['an overdrawn current account', 'desktop/overview-overdrawn.html', [BALANCES[0], { ...BALANCES[1], valuePaise: -150000 }]],
  ])('balances on %s read as shown', async (_n, shown, want) => {
    const r = iciciRig({ shown });
    await r.run();
    expect(r.sink.saves[0]).toMatchObject({ target: 'balances', holdings: want });
  });

  it.each([
    ['rows that do not add up to the card total', 'desktop/overview-mismatch.html'],
    ['an account type the reader does not know', 'desktop/overview-unknown-type.html'],
    ['a row whose last 4 is not its number\'s', 'desktop/overview-last4.html'],
    ['two savings accounts with the same last 4 digits', 'desktop/overview-duplicate.html'],
    ['the accounts card not the active one', 'desktop/overview-card-inactive.html'],
  ])('refuses the balances on %s: layout_changed, the deposits still read', async (_name, shown) => {
    const r = iciciRig({ shown });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=failed(layout_changed)', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => s.target)).toEqual(['deposits']);
  });

  it.each([
    ['the page whose tab count reads 0 against three rows', 'synthetic/deposits-fixed.html'],
    ['a row count that is not the tab count', 'desktop/deposits-count.html'],
    ['rows that do not add up to Total Deposits', 'desktop/deposits-mismatch.html'],
    ['a phone table that does not list the same amounts', 'desktop/deposits-phone-differs.html'],
    ['a maturity date that does not read', 'desktop/deposits-bad-date.html'],
    ['two deposits with the same last 4 digits', 'desktop/deposits-duplicate.html'],
    ['no tab count', 'desktop/deposits-no-count.html'],
    ['the RECURRING DEPOSIT tab', 'synthetic/deposits-recurring.html'],
  ])('refuses the deposits on %s, the balances still save', async (_name, deposits) => {
    const r = iciciRig({ deposits });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=failed(layout_changed)']);
    expect(r.sink.saves.map((s) => s.target)).toEqual(['balances']);
  });

  it('a dialog on the overview stops the balances read, and nothing on it is clicked', async () => {
    const r = iciciRig({ shown: 'desktop/overview-dialog.html' });
    const summary = await r.run();
    expect(stepCodes(summary)[1]).toMatch(/^read:balances=failed/);
    expect(r.host.clicks().some((s) => s.includes('modal'))).toBe(false);
  });
});

describe('ICICI page by page', () => {
  const load = (rel: string, url: string = ICICI.overview) => parsePage(url, fs.readFileSync(path.join(ICICI_FIXTURES, rel), 'utf8'));
  const readBalances: Goal = { kind: 'read', target: { kind: 'balances' } };
  const readDeposits: Goal = { kind: 'read', target: { kind: 'deposits' } };
  const step = (rel: string, goal: Goal, url?: string) => {
    const p = load(rel, url);
    return adapter.next(goal, p, adapter.classify(p));
  };
  const out = (rel: string, url?: string) => {
    const p = load(rel, url);
    return adapter.logout!(p, adapter.classify(p));
  };

  it('taps the eye only while the balances are hidden', () => {
    expect(step('synthetic/landing.html', readBalances)).toEqual({ type: 'click', selector: SEL.eye, label: 'Show balances' });
    expect(step('synthetic/landing-balances-shown.html', readBalances)).toEqual({ type: 'ready' });
  });

  it('reaches Fixed Deposits through the phone menu, one tap at a time', () => {
    expect(step('synthetic/landing-balances-shown.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
    // The open menu still holds the last section's items (Investments): tap Deposits first.
    expect(step('synthetic/mobile-phone-menu-open.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuDeposits, label: 'Deposits' });
    expect(step('desktop/menu-deposits.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuFixedDeposits, label: 'Fixed deposits' });
    expect(step('desktop/deposits.html', readDeposits, ICICI.deposits)).toEqual({ type: 'ready' });
  });

  it('never offers the iWish tab or any other Infinity item', () => {
    for (const rel of ['synthetic/deposits-fixed.html', 'synthetic/deposits-recurring.html', 'synthetic/mobile-phone-menu-open-deposits.html', 'desktop/menu-deposits.html']) {
      for (const goal of [readBalances, readDeposits]) {
        const a = step(rel, goal, ICICI.deposits) as { selector?: string };
        expect(a.selector ?? '').not.toMatch(/iwish|tabItem|PPF|SSY/i);
      }
    }
  });

  it('balances are read on the overview only', () => {
    expect(step('synthetic/account-summary.html', readBalances, `${ICICI.overview}`)).toEqual({ type: 'blocked', reason: 'unknown_page' });
  });

  it('a security prompt stops the login and the read, and logout clicks nothing on it', () => {
    expect(step('desktop/overview-security.html', { kind: 'login' })).toEqual({ type: 'blocked', reason: 'security_prompt' });
    expect(step('desktop/overview-security.html', readBalances)).toEqual({ type: 'blocked', reason: 'security_prompt' });
    expect(out('desktop/overview-security.html')).toBeNull();
  });

  it('the hidden idle-session modal on every page is not a dialog; a shown one is', () => {
    expect(step('synthetic/landing.html', { kind: 'login' })).toEqual({ type: 'ready' });
    expect(step('desktop/overview-dialog.html', readBalances)).toEqual({ type: 'blocked', reason: 'unknown_page' });
    expect(out('desktop/overview-dialog.html')).toBeNull();
  });

  it('logs out by the menu, its Log out, then the feedback page\'s Skip', () => {
    expect(out('desktop/deposits.html', ICICI.deposits)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
    expect(out('synthetic/mobile-phone-menu-open-deposits.html', ICICI.depositsMenu)).toEqual({ type: 'click', selector: SEL.menuLogout, label: 'Log out' });
    expect(out('synthetic/mobile-logout-feedback.html', ICICI.feedback)).toEqual({ type: 'click', selector: SEL.feedbackSkip, label: 'Skip' });
    expect(out('synthetic/logged-out.html', ICICI.loggedOut)).toBeNull();
    expect(out('synthetic/login.html', ICICI.login)).toBeNull();
  });

  it('the feedback page during a read means the session is over', () => {
    expect(step('synthetic/mobile-logout-feedback.html', readBalances, ICICI.feedback)).toEqual({ type: 'blocked', reason: 'session_lost' });
  });

  it('only the net banking pages and the logout\'s feedback page count as logged in', () => {
    expect(adapter.urlState(ICICI.login)).toBe('pre_login');
    expect(adapter.urlState(ICICI.start)).toBe('pre_login');
    for (const u of [ICICI.overview, ICICI.deposits, 'https://retailnetbanking.icici.bank.in/bank-account']) expect(adapter.urlState(u)).toBe('post_login');
    expect(adapter.urlState(ICICI.feedback)).toBe('post_login');
    for (const u of [
      ICICI.loggedOut,
      'https://infinity.icicibank.com/corp/X?bwayparam=X',
      'https://infinity.icici.bank.in/corp/X?FORMSGROUP_ID__=X',
      'https://www.icicibank.com/personal-banking/logout',
      'https://retailnetbanking.icici.bank.in/payments',
      'http://retailnetbanking.icici.bank.in/overview',
      'https://evil.example/overview',
    ]) {
      expect(adapter.urlState(u)).toBe('unknown');
    }
  });

  it('every label it gives an action is in its own label list', () => {
    const labels = new Set(adapter.actionLabels);
    const pages: [string, string][] = [
      ['synthetic/landing.html', ICICI.overview],
      ['synthetic/landing-balances-shown.html', ICICI.shown],
      ['synthetic/mobile-phone-menu-open.html', ICICI.menu],
      ['desktop/menu-deposits.html', ICICI.menuDeposits],
      ['desktop/deposits.html', ICICI.deposits],
      ['synthetic/mobile-phone-menu-open-deposits.html', ICICI.depositsMenu],
      ['synthetic/mobile-logout-feedback.html', ICICI.feedback],
    ];
    for (const [rel, url] of pages) {
      for (const goal of [readBalances, readDeposits]) {
        const a = step(rel, goal, url) as { label?: string };
        if (a.label) expect(labels.has(a.label)).toBe(true);
      }
      const o = out(rel, url) as { label?: string } | null;
      if (o?.label) expect(labels.has(o.label)).toBe(true);
    }
  });
});

describe('ICICI value parsers', () => {
  it.each([
    ['\u20b9 2,10,500.25', 210500.25],
    ['\u20b90,000.00', 0],
    ['\u20b9 1,75,000', 175000],
    ['INR 2,10,500.25', 210500.25],
    ['2,10,500.25 Cr', 210500.25],
    ['1,500.00 Dr', -1500],
    ['-\u20b91,500.00', -1500],
    ['\u20b9-1,500.00', -1500],
    ['12345.5', 12345.5],
    ['-\u20b90.00', 0],
  ])('reads %s', (raw, want) => expect(parseIciciAmount(raw)).toBe(want));

  it.each(['', '\u2022\u2022\u2022\u2022\u2022\u2022', 'abc', '-1,500.00 Dr', '--5', '1.234', '1,50,0000.00', '-1,500.00 Cr', '1,234,567', '1.2.3', '12,34'])(
    'refuses %j',
    (raw) => expect(parseIciciAmount(raw)).toBeNaN(),
  );

  it.each([
    ['Mar 31, 2027', '2027-03-31'],
    ['Jan 05, 2029', '2029-01-05'],
    ['Jan 5, 2029', '2029-01-05'],
    ['Jan 00, 2029', ''],
    ['Jan 32, 2029', ''],
    ['jun 15, 2028', '2028-06-15'],
    ['Feb 30, 2028', ''],
    ['31-03-2027', ''],
    ['Foo 1, 2027', ''],
    ['Mar 31 2027', ''],
  ])('date %s reads as %j', (raw, want) => expect(parseIciciDate(raw)).toBe(want));

  it.each([
    ['XXXXXXXX4321', '4321'],
    ['001234564321', '4321'],
    ['XXXX', ''],
    ['4321X', ''],
  ])('last 4 of %s is %j', (raw, want) => expect(lastFour(raw)).toBe(want));
});
