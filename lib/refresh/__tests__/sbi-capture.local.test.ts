/**
 * SBI's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from SBI_CAPTURE_DIR, for example:
 *
 *   SBI_CAPTURE_DIR=~/repo/pf-fixtures-capture/sbi npx vitest run lib/refresh/__tests__/sbi-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file.
 *
 * It runs on the real pages what sbi-engine.test.ts ran on them before they left git: every entry
 * the committed expected.json had for real/ (now embedded below, checked through checkFixture) and
 * every assertion of that test which read a real page, end to end through the engine as well. The
 * open sections with made-up rows (desktop/) are committed, so the engine runs here pair the real
 * login, landing, one-view and logout pages with those.
 */
import * as fs from 'fs';
import * as path from 'path';
import { sbiAdapter as adapter } from '../adapters/sbi';
import { adapterRig, fills } from '../testing/adapter-rig';
import { checkFixture, loadFixtureSet, parsePage, type FixtureEntry, type LoadedFixture } from '../testing/fixture-harness';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { DEPOSIT_HEADER, SBI, SBI_FIXTURES, sbiHost, sbiLogin, sbiPerson, SEL, TXN_HEADER, type SbiScenario } from '../testing/sbi-scenario';

blockNetwork();

const OV = SBI.oneView;
/**
 * Every amount and count on a real page reads 0, so each section yields one row the reader cannot
 * value: extractHoldings gives NaN, which is what the committed manifest wrote as null (checkFixture
 * compares the two as JSON, where NaN and null are the same word).
 */
const ZEROS: NonNullable<FixtureEntry['holdings']> = {
  balances: [{ ref: '0000', kind: 'account', label: 'Account', valuePaise: NaN }],
  deposits: [{ ref: 'fd-0000', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: NaN, maturityDate: '' }],
};

/** The committed expected.json's real/ entries, by the capture's own file name. */
const PAGES: Record<string, FixtureEntry> = {
  'real/login.html': { file: 'real/login.html', url: SBI.login, view: 'login', layout: 'desktop', title: 'YONO SBI' },
  'real/login-otp.html': { file: 'real/login-otp.html', url: `${SBI.login}?fx=otp`, view: 'otp', layout: 'desktop', title: 'YONO SBI' },
  'real/logged-out.html': { file: 'real/logged-out.html', url: `${SBI.login}?fx=logged-out`, view: 'login', layout: 'desktop', title: 'YONO SBI' },
  'real/landing.html': { file: 'real/landing.html', url: SBI.home, view: 'home', layout: 'desktop', title: 'YONO SBI' },
  'real/mobile-landing.html': { file: 'real/mobile-landing.html', url: `${SBI.home}?fx=mobile`, view: 'home', layout: 'desktop', title: 'YONO SBI' },
  'real/one-view.html': { file: 'real/one-view.html', url: OV, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
  'real/one-view-txn.html': { file: 'real/one-view-txn.html', url: `${OV}?fx=txn`, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
  'real/one-view-deposits.html': { file: 'real/one-view-deposits.html', url: `${OV}?fx=deposits`, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
  'real/mobile-one-view-deposits.html': { file: 'real/mobile-one-view-deposits.html', url: `${OV}?fx=mobile-deposits`, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
  'real/one-view-loans.html': { file: 'real/one-view-loans.html', url: `${OV}?fx=loans`, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
  'real/logout-confirm.html': { file: 'real/logout-confirm.html', url: `${OV}?fx=logout-confirm`, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
  'real/logout-feedback.html': { file: 'real/logout-feedback.html', url: `${OV}?fx=logout-feedback`, view: 'accounts', layout: 'desktop', title: 'YONO SBI', holdings: ZEROS },
};
/** The capture's own note on how the pages were scrubbed: beside real/, and not a page. */
const NOTES = 'real.json';

const BALANCES = [
  { ref: '4321', kind: 'savings', label: 'Savings', valuePaise: 21050025 },
  { ref: '8765', kind: 'current', label: 'Current', valuePaise: 150000 },
];
const DEPOSITS = [{ ref: 'fd-1111', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 10000000, maturityDate: '2027-03-31' }];
const LOGOUT = [SEL.menu, SEL.menuLogout, SEL.logoutYes, SEL.feedbackSkip];

describeLocalCapture('SBI_CAPTURE_DIR', 'SBI real pages (local capture)', (dir) => {
  const files = htmlFiles(dir);
  /** A real page from the capture. */
  const page = (f: string) => parsePage(PAGES[f].url, fs.readFileSync(path.join(dir, f), 'utf8'), PAGES[f].title);
  /** A committed page (desktop/: the open sections with made-up rows), as the old test read it. */
  const set = loadFixtureSet(SBI_FIXTURES);
  const committed = (f: string) => {
    const x = set.fixtures.find((y) => y.file === f)!;
    return parsePage(x.url, x.html, x.title);
  };
  const next = (f: string, target: 'balances' | 'deposits' = 'balances') => {
    const p = page(f);
    return adapter.next({ kind: 'read', target: { kind: target } }, p, adapter.classify(p));
  };
  /** The real pages stand in for synthetic/ through the host, so the engine runs as it did. */
  const sbiRig = (sc: SbiScenario = {}, person = true) => {
    const r = adapterRig({ adapter, host: (c) => sbiHost(c, { ...sc, capture: dir }), logins: [sbiLogin()] });
    if (person) sbiPerson(r.clock, r.host, sc);
    return r;
  };

  it('holds every page this test knows, and no other', () => {
    expect(files.sort()).toEqual(Object.keys(PAGES).sort());
    expect(fs.statSync(path.join(dir, NOTES)).isFile()).toBe(true);
  });

  for (const [f, want] of Object.entries(PAGES)) {
    it(`${f} reads as ${want.view}/${want.layout}`, () => {
      const loaded: LoadedFixture = { ...want, html: fs.readFileSync(path.join(dir, f), 'utf8') };
      // The check names only: a failure never prints what a real page holds.
      expect(checkFixture(adapter, loaded).map((p) => p.split(':')[0])).toEqual([]);
    });
  }

  describe('SBI end to end (user_types)', () => {
    it("the person signs in on SBI's page; the app fills nothing, opens each section, saves only the primary holder's accounts and logs out", async () => {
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

    it("a logout that cannot find the menu's Logout ends quietly: the reads stay done", async () => {
      const r = sbiRig({ menuBroken: true });
      const summary = await r.run();
      expect(summary.status).toBe('done');
      expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    });
  });

  describe('SBI adapter details', () => {
    it('opens the closed section for each target, waits while SBI loads, and is ready once it is open', () => {
      expect(next('real/landing.html')).toEqual({ type: 'click', selector: SEL.viewAll, label: 'View all accounts' });
      expect(next('real/mobile-landing.html')).toEqual({ type: 'click', selector: SEL.viewAll, label: 'View all accounts' });
      expect(next('real/one-view.html')).toEqual({ type: 'click', selector: TXN_HEADER, label: 'Transaction accounts' });
      expect(next('real/one-view.html', 'deposits')).toEqual({ type: 'click', selector: DEPOSIT_HEADER, label: 'Deposits' });
      expect(next('real/one-view-txn.html')).toEqual({ type: 'ready' });
      expect(next('real/one-view-txn.html', 'deposits')).toEqual({ type: 'click', selector: DEPOSIT_HEADER, label: 'Deposits' });
      expect(next('real/one-view-deposits.html', 'deposits')).toEqual({ type: 'ready' });
      expect(next('real/mobile-one-view-deposits.html', 'deposits')).toEqual({ type: 'ready' });
      expect(next('real/logout-confirm.html')).toEqual({ type: 'blocked', reason: 'unknown_page' });
    });

    it('logs out through the phone menu, the confirmation and the feedback popup, each click letting only its own dialog through', () => {
      const at = (p: ReturnType<typeof page>) => adapter.logout!(p, adapter.classify(p));
      expect(at(page('real/one-view-deposits.html'))).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
      expect(at(page('real/landing.html'))).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
      const menu = at(committed('desktop/menu-open.html'))!;
      const confirm = at(page('real/logout-confirm.html'))!;
      const feedback = at(page('real/logout-feedback.html'))!;
      expect([menu, confirm, feedback].map((a) => a.type === 'click' && a.selector)).toEqual([SEL.menuLogout, SEL.logoutYes, SEL.feedbackSkip]);
      // Each click's own blockers let its dialog through and still block any other.
      const allowed = (a: typeof menu, p: ReturnType<typeof page>) => a.type === 'click' && !a.blockers!.some((b) => p.doc.querySelector(b));
      expect(allowed(confirm, page('real/logout-confirm.html'))).toBe(true);
      expect(allowed(feedback, page('real/logout-feedback.html'))).toBe(true);
      expect(allowed(confirm, committed('desktop/menu-open.html'))).toBe(false);
      // Nothing on a page that is not logged in.
      expect(at(page('real/login.html'))).toBeNull();
      expect(adapter.maxLogoutClicks).toBe(4);
    });

    it('blocks every action while a dialog or the menu shows, and only then', () => {
      const shows = (f: string) => adapter.blockers.some((b) => page(f).doc.querySelector(b) !== null);
      for (const f of ['real/logout-confirm.html', 'real/logout-feedback.html']) expect(shows(f)).toBe(true);
      for (const f of ['real/landing.html', 'real/one-view.html', 'real/one-view-txn.html']) expect(shows(f)).toBe(false);
    });

    it('describes only the username and password (filled in autofill), each one field, and no OTP form', () => {
      const p = page('real/login.html');
      expect(adapter.maxLoginMode).toBe('autofill');
      expect(adapter.loginForm(p, adapter.classify(p))).toEqual({ username: SEL.username, password: SEL.password, submit: SEL.loginSubmit });
      expect(p.doc.querySelectorAll(SEL.username)).toHaveLength(1);
      expect(p.doc.querySelectorAll(SEL.password)).toHaveLength(1);
      const otp = page('real/login-otp.html');
      expect(adapter.otpForm(otp, adapter.classify(otp))).toBeNull();
    });
  });
});
