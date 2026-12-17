/**
 * ICICI's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from ICICI_CAPTURE_DIR, for example:
 *
 *   ICICI_CAPTURE_DIR=~/repo/pf-fixtures-capture/icici npx vitest run lib/refresh/__tests__/icici-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file.
 *
 * It runs on the real pages what icici-engine.test.ts ran on them before they left git: every entry
 * the committed expected.json had for real/ (now embedded below, checked through checkFixture) and
 * every assertion of that test which read a real page, end to end through the engine as well. The
 * overview and the Fixed Deposits list with made-up rows (desktop/) are committed, so the engine
 * runs here pair the real login, overview, menu and logout pages with those.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Goal } from '../adapter';
import { iciciAdapter as adapter } from '../adapters/icici';
import { adapterRig, fills } from '../testing/adapter-rig';
import { checkFixture, loadFixtureSet, parsePage, type FixtureEntry, type LoadedFixture } from '../testing/fixture-harness';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { ICICI, ICICI_FIXTURES, iciciHost, iciciLogin, iciciPerson, SEL, type IciciScenario } from '../testing/icici-scenario';

blockNetwork();

/**
 * Every amount and count on a real page reads 0. Where the card total or the tab count cannot be
 * valued, extractHoldings gives NaN, which is what the committed manifest wrote as null
 * (checkFixture compares the two as JSON, where NaN and null are the same word).
 */
const NO_BALANCE: NonNullable<FixtureEntry['holdings']> = { balances: [{ ref: '0000', kind: 'account', label: 'Account', valuePaise: NaN }] };
const NO_DEPOSIT: NonNullable<FixtureEntry['holdings']> = { deposits: [{ ref: 'fd-0000', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: NaN, maturityDate: '' }] };
/** The one account the shown overview lists, whose balance reads 0. */
const ZERO_BALANCE: NonNullable<FixtureEntry['holdings']> = { balances: [{ ref: '0000', kind: 'savings', label: 'Savings', valuePaise: 0 }] };
const TITLE = 'ICICI Bank';

/** The committed expected.json's real/ entries, by the capture's own file name. */
const PAGES: Record<string, FixtureEntry> = {
  'real/login.html': { file: 'real/login.html', url: ICICI.login, view: 'login', layout: 'desktop', title: TITLE },
  'real/landing.html': { file: 'real/landing.html', url: ICICI.overview, view: 'home', layout: 'desktop', title: TITLE, holdings: NO_BALANCE },
  'real/landing-balances-shown.html': { file: 'real/landing-balances-shown.html', url: ICICI.shown, view: 'home', layout: 'desktop', title: TITLE, holdings: ZERO_BALANCE },
  'real/account-summary.html': { file: 'real/account-summary.html', url: 'https://retailnetbanking.icici.bank.in/bank-account', view: 'accounts', layout: 'desktop', title: TITLE },
  'real/deposits-fixed.html': { file: 'real/deposits-fixed.html', url: ICICI.deposits, view: 'fds', layout: 'desktop', title: TITLE, holdings: NO_DEPOSIT },
  'real/deposits-recurring.html': { file: 'real/deposits-recurring.html', url: `${ICICI.deposits}?fx=recurring`, view: 'fds', layout: 'desktop', title: TITLE, holdings: NO_DEPOSIT },
  'real/logged-out.html': { file: 'real/logged-out.html', url: ICICI.loggedOut, view: 'unknown', layout: 'desktop', title: TITLE },
  'real/mobile-landing.html': { file: 'real/mobile-landing.html', url: `${ICICI.overview}?fx=mobile`, view: 'home', layout: 'desktop', title: TITLE, holdings: NO_BALANCE },
  'real/mobile-phone-menu-open.html': { file: 'real/mobile-phone-menu-open.html', url: ICICI.menu, view: 'home', layout: 'desktop', title: TITLE },
  'real/mobile-phone-menu-accounts.html': { file: 'real/mobile-phone-menu-accounts.html', url: `${ICICI.overview}?fx=menu-accounts`, view: 'home', layout: 'desktop', title: TITLE },
  'real/mobile-phone-menu-open-deposits.html': { file: 'real/mobile-phone-menu-open-deposits.html', url: ICICI.depositsMenu, view: 'fds', layout: 'desktop', title: TITLE },
  'real/mobile-deposits-fixed.html': { file: 'real/mobile-deposits-fixed.html', url: `${ICICI.deposits}?fx=mobile`, view: 'fds', layout: 'desktop', title: TITLE, holdings: NO_DEPOSIT },
  'real/mobile-logout-feedback.html': { file: 'real/mobile-logout-feedback.html', url: 'https://infinity.icici.bank.in/corp/?FED_ID=X', view: 'home', layout: 'desktop', title: TITLE },
};
/** The capture's own note on how the pages were scrubbed: beside real/, and not a page. */
const NOTES = 'real.json';

/** What the made-up rows of the committed desktop/ pages read as, through the engine. */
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

describeLocalCapture('ICICI_CAPTURE_DIR', 'ICICI real pages (local capture)', (dir) => {
  const files = htmlFiles(dir);
  const set = loadFixtureSet(ICICI_FIXTURES);
  /** A page, real from the capture or committed (desktop/: the made-up rows), as the old test read it. */
  const load = (rel: string, url: string = ICICI.overview) => {
    if (rel.startsWith('real/')) return parsePage(url, fs.readFileSync(path.join(dir, rel), 'utf8'), PAGES[rel].title);
    const x = set.fixtures.find((y) => y.file === rel)!;
    return parsePage(url, x.html, x.title);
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
  /** The real pages stand in for synthetic/ through the host, so the engine runs as it did. */
  const iciciRig = (sc: IciciScenario = {}, person = true) => {
    const r = adapterRig({ adapter, host: (c) => iciciHost(c, { ...sc, capture: dir }), logins: [iciciLogin()] });
    if (person) iciciPerson(r.clock, r.host);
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

  describe('ICICI end to end (user_types)', () => {
    it("the person signs in on ICICI's page; the app fills nothing, shows the balances, opens Fixed Deposits, saves both and logs out", async () => {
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

    it('balances on the page whose amounts read 0 read as shown', async () => {
      const r = iciciRig({ shown: 'synthetic/landing-balances-shown.html' });
      await r.run();
      expect(r.sink.saves[0]).toMatchObject({ target: 'balances', holdings: ZERO_BALANCE.balances });
    });

    it.each([
      ['the page whose tab count reads 0 against three rows', 'synthetic/deposits-fixed.html'],
      ['the RECURRING DEPOSIT tab', 'synthetic/deposits-recurring.html'],
    ])('refuses the deposits on %s, the balances still save', async (_name, deposits) => {
      const r = iciciRig({ deposits });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=failed(layout_changed)']);
      expect(r.sink.saves.map((s) => s.target)).toEqual(['balances']);
    });
  });

  describe('ICICI page by page', () => {
    it('taps the eye only while the balances are hidden', () => {
      expect(step('real/landing.html', readBalances)).toEqual({ type: 'click', selector: SEL.eye, label: 'Show balances' });
      expect(step('real/landing-balances-shown.html', readBalances)).toEqual({ type: 'ready' });
    });

    it('reaches Fixed Deposits through the phone menu, one tap at a time', () => {
      expect(step('real/landing-balances-shown.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
      // The open menu still holds the last section's items (Investments): tap Deposits first.
      expect(step('real/mobile-phone-menu-open.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuDeposits, label: 'Deposits' });
      expect(step('desktop/menu-deposits.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuFixedDeposits, label: 'Fixed deposits' });
      expect(step('desktop/deposits.html', readDeposits, ICICI.deposits)).toEqual({ type: 'ready' });
    });

    it('never offers the iWish tab or any other Infinity item', () => {
      for (const rel of ['real/deposits-fixed.html', 'real/deposits-recurring.html', 'real/mobile-phone-menu-open-deposits.html', 'desktop/menu-deposits.html']) {
        for (const goal of [readBalances, readDeposits]) {
          const a = step(rel, goal, ICICI.deposits) as { selector?: string };
          expect(a.selector ?? '').not.toMatch(/iwish|tabItem|PPF|SSY/i);
        }
      }
    });

    it('balances are read on the overview only', () => {
      expect(step('real/account-summary.html', readBalances, `${ICICI.overview}`)).toEqual({ type: 'blocked', reason: 'unknown_page' });
    });

    it('the hidden idle-session modal on every page is not a dialog', () => {
      expect(step('real/landing.html', { kind: 'login' })).toEqual({ type: 'ready' });
    });

    it("logs out by the menu, its Log out, then the feedback page's Skip", () => {
      expect(out('desktop/deposits.html', ICICI.deposits)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
      expect(out('real/mobile-phone-menu-open-deposits.html', ICICI.depositsMenu)).toEqual({ type: 'click', selector: SEL.menuLogout, label: 'Log out' });
      expect(out('real/mobile-logout-feedback.html', ICICI.feedback)).toEqual({ type: 'click', selector: SEL.feedbackSkip, label: 'Skip' });
      expect(out('real/logged-out.html', ICICI.loggedOut)).toBeNull();
      expect(out('real/login.html', ICICI.login)).toBeNull();
    });

    it('the feedback page during a read means the session is over', () => {
      expect(step('real/mobile-logout-feedback.html', readBalances, ICICI.feedback)).toEqual({ type: 'blocked', reason: 'session_lost' });
    });

    it('every label it gives an action is in its own label list', () => {
      const labels = new Set(adapter.actionLabels);
      const pages: [string, string][] = [
        ['real/landing.html', ICICI.overview],
        ['real/landing-balances-shown.html', ICICI.shown],
        ['real/mobile-phone-menu-open.html', ICICI.menu],
        ['desktop/menu-deposits.html', ICICI.menuDeposits],
        ['desktop/deposits.html', ICICI.deposits],
        ['real/mobile-phone-menu-open-deposits.html', ICICI.depositsMenu],
        ['real/mobile-logout-feedback.html', ICICI.feedback],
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
});
