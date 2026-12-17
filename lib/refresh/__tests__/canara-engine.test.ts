/**
 * Canara through the engine, end to end, on its hand-written pages (__fixtures__/canara) and a fake
 * host. No browser and no network: blockNetwork() fails any attempt. Canara's own pages stay outside
 * the repo and are read by canara-capture.local.test.ts.
 */
import * as fs from 'fs';
import * as path from 'path';
import { canaraAdapter as adapter, parseCanaraAmount, parseCanaraDate } from '../adapters/canara';
import type { Goal } from '../adapter';
import { parsePage } from '../testing/fixture-harness';
import { adapterRig, fills } from '../testing/adapter-rig';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { CANARA, CANARA_FIXTURES, canaraHost, canaraLogin, canaraPerson, SEL, type CanaraScenario } from '../testing/canara-scenario';

blockNetwork();

const BALANCES = [
  { ref: '4321', kind: 'savings', label: 'Savings', valuePaise: 21050025 },
  { ref: '8765', kind: 'savings', label: 'Savings', valuePaise: 150000 },
];
const DEPOSITS = [
  { ref: 'fd-1111', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 10000000, maturityDate: '2027-03-31' },
  { ref: 'fd-2222', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 5000000, maturityDate: '2028-06-15' },
];
const TO_SUMMARY = [SEL.appNoticeOk, SEL.menu, SEL.menuSummary];

function canaraRig(sc: CanaraScenario = {}, person = true) {
  const r = adapterRig({ adapter, host: (c) => canaraHost(c, sc), logins: [canaraLogin()] });
  if (person) canaraPerson(r.clock, r.host);
  return r;
}

describe('Canara end to end (user_types)', { timeout: 30_000 }, () => {
  it('the person signs in on Canara\'s page; the app fills nothing, saves the balances and deposits, and logs out', async () => {
    const r = canaraRig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => [s.target, s.holdings])).toEqual([
      ['balances', BALANCES],
      ['deposits', DEPOSITS],
    ]);
    expect(r.sink.saves.every((s) => s.memberId === 'member-1' && s.provider === 'canara')).toBe(true);
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.host.clicks()).toEqual([...TO_SUMMARY, SEL.tabDeposits, SEL.logout]);
    expect(r.host.currentUrl).toBe(CANARA.loggedOut);
    // The app loaded no address but Canara's own start page, and read nothing before the address said logged in.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([CANARA.start]);
    const firstSnap = r.host.log.find((a) => a.op === 'snapshot') as { url: string };
    expect(firstSnap.url).toBe(CANARA.landing);
  });

  it('with no app notice after login, the reader goes straight to the menu', async () => {
    const r = canaraRig({ landing: 'mobile/home.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.host.clicks().slice(0, 2)).toEqual([SEL.menu, SEL.menuSummary]);
  });

  it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
    const r = canaraRig({}, false);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_timeout)');
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });

  it('the pages whose amounts and counts read 0 are refused: nothing is saved', async () => {
    const r = canaraRig({ accounts: 'synthetic/mobile-account-summary.html', deposits: 'synthetic/mobile-account-summary-term-deposits.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=failed(layout_changed)', 'read:deposits=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
    expect(r.host.currentUrl).toBe(CANARA.loggedOut);
  });

  it('no term deposit reads as done and saves nothing; the balances still save', async () => {
    const r = canaraRig({ deposits: 'mobile/deposits-none.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => [s.target, s.holdings.length])).toEqual([['balances', 2], ['deposits', 0]]);
  });

  it('an overdrawn savings account reads below 0', async () => {
    const r = canaraRig({ accounts: 'mobile/accounts-overdrawn.html' });
    await r.run();
    expect(r.sink.saves[0].holdings).toEqual([BALANCES[0], { ...BALANCES[1], valuePaise: -150000 }]);
  });

  it.each(['landing-other-notice.html', 'landing-two-notices.html'])('a notice other than the app notice (%s) stops the read, and nothing on it is tapped', async (file) => {
    const r = canaraRig({ landing: `mobile/${file}` });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=failed(layout_changed)', 'read:deposits=failed(layout_changed)']);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });

  it('a password notice after login stops the run as a security prompt', async () => {
    const r = canaraRig({ landing: 'mobile/landing-password.html' });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toMatch(/security_prompt/);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });
});

// The landing and Account Summary pages carry the three dozen notices Canara keeps in every page, so
// a run through the engine parses a lot of HTML. Give these suites room on a slow CI runner.
const SLOW = { timeout: 30_000 };

describe('Canara page by page', SLOW, () => {
  // Parse each page once: classify, next and logout only read the page, so the parsed page can be shared.
  const pages = new Map<string, ReturnType<typeof parsePage>>();
  const load = (rel: string, url: string = CANARA.home) => {
    const key = `${url} ${rel}`;
    let p = pages.get(key);
    if (!p) {
      p = parsePage(url, fs.readFileSync(path.join(CANARA_FIXTURES, rel), 'utf8'));
      pages.set(key, p);
    }
    return p;
  };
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

  it('Canara keeps over thirty hidden notices in every page: none of them is a dialog', () => {
    expect(step('synthetic/mobile-landing.html', readBalances)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
    expect(step('synthetic/mobile-account-summary.html', readBalances, CANARA.accounts)).toEqual({ type: 'ready' });
  });

  it('taps the app notice\'s Ok only while it shows, with only that notice let through', () => {
    const a = step('mobile/landing-app-qr.html', readBalances) as { type: string; selector: string; label: string; blockers: string[] };
    expect([a.type, a.selector, a.label]).toEqual(['click', SEL.appNoticeOk, 'Close the app notice']);
    expect(a.blockers.length).toBeGreaterThan(0);
    expect(a.blockers.every((b) => b.includes(':not([id="corpAppDownloadQRRetail"])'))).toBe(true);
    expect(out('mobile/landing-app-qr.html')).toMatchObject({ type: 'click', selector: SEL.appNoticeOk });
  });

  it('reaches the Account Summary through the side menu, one tap at a time', () => {
    expect(step('synthetic/mobile-landing.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
    expect(step('synthetic/mobile-phone-menu-open-landing.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuSummary, label: 'Account summary' });
    expect(step('mobile/menu.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuSummary, label: 'Account summary' });
  });

  it('opens Accounts & Services first when it is closed', () => {
    const html = fs
      .readFileSync(path.join(CANARA_FIXTURES, 'synthetic/mobile-phone-menu-open-landing.html'), 'utf8')
      .replace(/(alt="Accounts &amp; Services"[^>]*aria-expanded=)"true"/, '$1"false"');
    const p = parsePage(CANARA.menu, html);
    const doc = p.doc;
    // Close the group the way Canara draws it: its items hidden.
    const leaf = doc.querySelector(SEL.menuSummary)!;
    leaf.closest('ul')!.setAttribute('style', 'display: none;');
    expect(adapter.next(readBalances, p, adapter.classify(p))).toEqual({ type: 'click', selector: SEL.menuAccounts, label: 'Accounts and services' });
  });

  it('taps the tab the read needs, and is ready on its own tab only', () => {
    expect(step('mobile/accounts.html', readBalances, CANARA.accounts)).toEqual({ type: 'ready' });
    expect(step('mobile/accounts.html', readDeposits, CANARA.accounts)).toEqual({ type: 'click', selector: SEL.tabDeposits, label: 'Term deposits' });
    expect(step('mobile/deposits.html', readDeposits, CANARA.deposits)).toEqual({ type: 'ready' });
    expect(step('mobile/deposits.html', readBalances, CANARA.deposits)).toEqual({ type: 'click', selector: SEL.tabBalances, label: 'Current and savings' });
    expect(step('mobile/deposits-none.html', readDeposits, CANARA.deposits)).toEqual({ type: 'ready' });
  });

  it('waits while the list has not caught up with the tab', () => {
    expect(step('mobile/accounts-stale.html', readDeposits, CANARA.deposits)).toMatchObject({ type: 'waitFor', label: 'Canara accounts' });
    expect(step('mobile/deposits-stale.html', readDeposits, CANARA.deposits)).toMatchObject({ type: 'waitFor', label: 'Canara accounts' });
  });

  it('stops on a page it does not know, and taps nothing on it', () => {
    for (const rel of ['synthetic/account-summary.html', 'synthetic/mobile-phone-menu-open.html']) {
      expect(step(rel, { kind: 'login' })).toEqual({ type: 'blocked', reason: 'unknown_page' });
      expect(step(rel, readBalances)).toEqual({ type: 'blocked', reason: 'unknown_page' });
      expect(out(rel)).toBeNull();
    }
  });

  it('the wide page has no phone Menu button: the read stops there', () => {
    // After the app notice, the wide landing page is home, but the reader reads only the phone layout.
    const html = fs.readFileSync(path.join(CANARA_FIXTURES, 'synthetic/landing-app-qr.html'), 'utf8').replace(/id="corpAppDownloadQRRetail" style="display:flex;"/, 'id="corpAppDownloadQRRetail"');
    const p = parsePage(CANARA.home, html);
    expect(adapter.next(readBalances, p, adapter.classify(p))).toEqual({ type: 'blocked', reason: 'unknown_page' });
  });

  it('a password notice stops the login and the read, and logout taps nothing on it', () => {
    expect(step('mobile/landing-password.html', { kind: 'login' })).toEqual({ type: 'blocked', reason: 'security_prompt' });
    expect(step('mobile/landing-password.html', readBalances)).toEqual({ type: 'blocked', reason: 'security_prompt' });
    expect(out('mobile/landing-password.html')).toBeNull();
  });

  it('a shown notice that asks for a password is a security prompt, even with no warning words', () => {
    const html = fs
      .readFileSync(path.join(CANARA_FIXTURES, 'synthetic/mobile-landing.html'), 'utf8')
      .replace('</body>', '<div class="modal-window" id="x" style="display:flex;"><div role="dialog"><p>Enter it again</p><input type="password"></div></div></body>');
    const p = parsePage(CANARA.home, html);
    expect(adapter.classify(p).view).toBe('security_prompt');
    expect(adapter.next(readBalances, p, adapter.classify(p))).toEqual({ type: 'blocked', reason: 'security_prompt' });
    expect(adapter.logout!(p, adapter.classify(p))).toBeNull();
  });

  it('another notice stops the read, and logout taps nothing under it', () => {
    for (const rel of ['mobile/landing-other-notice.html', 'mobile/landing-two-notices.html']) {
      expect(step(rel, readBalances)).toEqual({ type: 'blocked', reason: 'unknown_page' });
      expect(out(rel)).toBeNull();
    }
  });

  it('leaves the CAPTCHA, the OTP and the login page to the person', () => {
    expect(step('synthetic/login-otp.html', { kind: 'login' }, CANARA.login)).toEqual({ type: 'needs_user', kind: 'otp' });
    expect(step('synthetic/login.html', { kind: 'login' }, CANARA.login)).toEqual({ type: 'needs_user', kind: 'login' });
    // During a read, the login page again: the engine fails the step as session_lost.
    expect(step('synthetic/after-back.html', readBalances, CANARA.login)).toEqual({ type: 'needs_user', kind: 'login' });
  });

  it('logs out by the header\'s Logout, and taps nothing on the logged-out page', () => {
    expect(out('mobile/deposits.html', CANARA.deposits)).toEqual({ type: 'click', selector: SEL.logout, label: 'Log out' });
    expect(out('synthetic/mobile-landing.html')).toEqual({ type: 'click', selector: SEL.logout, label: 'Log out' });
    expect(out('synthetic/mobile-logged-out.html', CANARA.loggedOut)).toBeNull();
    expect(out('synthetic/login.html', CANARA.login)).toBeNull();
  });

  it('the logged-out page during a read means the session is over', () => {
    expect(step('synthetic/mobile-logged-out.html', readBalances, CANARA.loggedOut)).toEqual({ type: 'blocked', reason: 'session_lost' });
  });

  it('only Canara\'s own https origin, at its root path, counts', () => {
    expect(adapter.urlState(CANARA.start)).toBe('pre_login');
    expect(adapter.urlState(CANARA.login)).toBe('pre_login');
    expect(adapter.urlState('https://online.canarabank.bank.in/?module=login&page=login-otp')).toBe('pre_login');
    for (const u of [CANARA.landing, CANARA.accounts, CANARA.loggedOut]) expect(adapter.urlState(u)).toBe('post_login');
    for (const u of [
      'http://online.canarabank.bank.in/?module=customer',
      'https://evil.example/?module=customer',
      'https://www.canarabank.bank.in/?module=customer',
      'https://online.canarabank.bank.in/digx/v1/accounts?module=customer',
      'https://online.canarabank.bank.in/?module=customer&module=login',
      'https://online.canarabank.bank.in/?module=other',
      'https://online.canarabank.bank.in/?page=X',
      'not a url',
    ]) {
      expect(adapter.urlState(u)).toBe('unknown');
    }
  });

  it('every label it gives an action is in its own label list', () => {
    const labels = new Set(adapter.actionLabels);
    const pages: [string, string][] = [
      ['mobile/landing-app-qr.html', CANARA.landing],
      ['synthetic/mobile-landing.html', CANARA.home],
      ['synthetic/mobile-phone-menu-open-landing.html', CANARA.menu],
      ['mobile/accounts.html', CANARA.accounts],
      ['mobile/accounts-stale.html', CANARA.accounts],
      ['mobile/deposits.html', CANARA.deposits],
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

// The scrub check that ran here on Canara's own pages now runs in canara-capture.local.test.ts,
// where those pages are. This one guards what is committed: every number in this folder is made up.
describe('the committed Canara pages', () => {
  it('hold no number that could be a real one: every long digit run starts with two zeros', () => {
    const files = ['synthetic', 'mobile'].flatMap((d) => fs.readdirSync(path.join(CANARA_FIXTURES, d)).map((f) => path.join(CANARA_FIXTURES, d, f)));
    expect(files.length).toBeGreaterThan(30);
    for (const f of files) {
      const body = fs.readFileSync(f, 'utf8');
      // An account-length run that starts 1 to 9 could be an Aadhaar or a real account number; a
      // made-up one here starts with two zeros. A 10-digit run starting 6 to 9 could be a phone number.
      const long = body.match(/(?<![0-9])(?!00)[0-9]{9,}(?![0-9])/g) ?? [];
      const phone = body.match(/(?<![0-9])[6-9][0-9]{9}(?![0-9])/g) ?? [];
      expect([path.basename(f), long, phone]).toEqual([path.basename(f), [], []]);
    }
  });
});

describe('Canara value parsers', () => {
  it.each([
    ['\u20b9 2,10,500.25', 210500.25],
    ['\u20b9 2,10,500.25 INR', 210500.25],
    ['2,10,500.25 Cr', 210500.25],
    ['1,500.00 Dr', -1500],
    ['-\u20b9 1,500.00', -1500],
    ['\u20b9 -1,500.00', -1500],
    ['12345.5', 12345.5],
    ['-0.00', 0],
  ])('reads %s', (raw, want) => expect(parseCanaraAmount(raw)).toBe(want));

  it.each(['', 'abc', '-1,500.00 Dr', '--5', '1,500.00 -Cr', '1.234', '1,50,0000.00', '-1,500.00 Cr', '12,34', '1,234,567', '1.2.3', '1 500.00', '15 00'])(
    'refuses %j',
    (raw) => expect(parseCanaraAmount(raw)).toBeNaN(),
  );

  it.each([
    ['31 Mar 2027', '2027-03-31'],
    ['05 Jan 2029', '2029-01-05'],
    ['31 Feb 2027', ''],
    ['00 Jan 0000', ''],
    ['32 Mar 2027', ''],
    ['5 Jan 2029', ''],
    ['31-Mar-2027', ''],
    ['31-03-2027', ''],
    ['2027-03-31', ''],
    ['31 Foo 2027', ''],
  ])('date %s reads as %j', (raw, want) => expect(parseCanaraDate(raw)).toBe(want));
});
