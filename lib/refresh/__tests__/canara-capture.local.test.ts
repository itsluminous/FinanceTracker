/**
 * Canara's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from CANARA_CAPTURE_DIR, for example:
 *
 *   CANARA_CAPTURE_DIR=~/repo/pf-fixtures-capture/canara npx vitest run lib/refresh/__tests__/canara-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file.
 *
 * It runs on the real pages what canara-engine.test.ts ran on them before they left git: every entry
 * the committed expected.json had for real/ (now embedded below, checked through checkFixture) and
 * every assertion of that test which read a real page, end to end through the engine as well. The
 * pages with made-up rows (mobile/) are committed, so the engine runs here pair the real Account
 * Summary tabs with those. The scrub check that stood at the end of canara-engine.test.ts is here
 * too: it is a check on the capture, not on anything committed.
 */
import * as fs from 'fs';
import * as path from 'path';
import { canaraAdapter as adapter } from '../adapters/canara';
import type { Goal } from '../adapter';
import { adapterRig } from '../testing/adapter-rig';
import { checkFixture, parsePage, type FixtureEntry, type LoadedFixture } from '../testing/fixture-harness';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { CANARA, canaraHost, canaraLogin, canaraPerson, SEL, type CanaraScenario } from '../testing/canara-scenario';

blockNetwork();

const O = 'https://online.canarabank.bank.in';
const TITLE = 'Canara Bank - Netbanking Login';
/**
 * Every amount and count on a real page reads 0, so each tab's card says no account while a row is
 * drawn: the list is refused whole and extractHoldings gives one holding the engine cannot value.
 * The committed manifest wrote that NaN as null, and checkFixture compares the two as JSON, where
 * NaN and null are the same word.
 */
const BAD_B: NonNullable<FixtureEntry['holdings']>['balances'] = [{ ref: '0000', kind: 'account', label: 'Account', valuePaise: NaN }];
const BAD_D: NonNullable<FixtureEntry['holdings']>['deposits'] = [
  { ref: 'fd-0000', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: NaN, maturityDate: '' },
];

/** The committed expected.json's real/ entries, by the capture's own file name. */
const PAGES: Record<string, FixtureEntry> = {
  'real/login.html': { file: 'real/login.html', url: `${O}/?module=login`, view: 'login', layout: 'mobile', title: TITLE },
  'real/after-back.html': { file: 'real/after-back.html', url: `${O}/?module=login`, view: 'login', layout: 'mobile', title: TITLE },
  'real/login-otp.html': { file: 'real/login-otp.html', url: `${O}/?module=login&page=login-otp`, view: 'otp', layout: 'mobile', title: TITLE },
  'real/mobile-landing.html': {
    file: 'real/mobile-landing.html', url: `${O}/?module=customer`, view: 'home', layout: 'mobile', title: TITLE,
    holdings: { balances: BAD_B, deposits: BAD_D },
  },
  'real/landing-app-qr.html': {
    file: 'real/landing-app-qr.html', url: `${O}/?module=customer&fx=wide`, view: 'home', layout: 'mobile', title: TITLE, holdings: { balances: BAD_B },
  },
  'real/mobile-phone-menu-open-landing.html': {
    file: 'real/mobile-phone-menu-open-landing.html', url: `${O}/?module=customer&fx=menu`, view: 'home', layout: 'mobile', title: TITLE,
  },
  'real/mobile-phone-menu-open.html': {
    file: 'real/mobile-phone-menu-open.html', url: `${O}/?module=customer&page=X&fx=menu`, view: 'unknown', layout: 'mobile', title: TITLE,
  },
  'real/mobile-account-summary.html': {
    file: 'real/mobile-account-summary.html', url: `${O}/?module=customer&page=X`, view: 'accounts', layout: 'mobile', title: TITLE,
    holdings: { balances: BAD_B, deposits: BAD_D },
  },
  'real/mobile-account-summary-term-deposits.html': {
    file: 'real/mobile-account-summary-term-deposits.html', url: `${O}/?module=customer&page=X&fx=td`, view: 'accounts', layout: 'mobile', title: TITLE,
    holdings: { deposits: BAD_D, balances: BAD_B },
  },
  'real/account-summary.html': {
    file: 'real/account-summary.html', url: `${O}/?module=customer&page=X&fx=wide`, view: 'unknown', layout: 'mobile', title: TITLE,
  },
  'real/mobile-logged-out.html': {
    file: 'real/mobile-logged-out.html', url: `${O}/?module=customer&page=X&fx=out`, view: 'home', layout: 'mobile', title: TITLE,
  },
};
/** The capture's own note on how the pages were scrubbed: beside real/, and not a page. */
const NOTES = 'real.json';

const readBalances: Goal = { kind: 'read', target: { kind: 'balances' } };
const readDeposits: Goal = { kind: 'read', target: { kind: 'deposits' } };

describeLocalCapture('CANARA_CAPTURE_DIR', 'Canara real pages (local capture)', (dir) => {
  const files = htmlFiles(dir);
  const body = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  /** A real page from the capture, parsed once: classify, next and logout only read it. */
  const parsed = new Map<string, ReturnType<typeof parsePage>>();
  const page = (f: string) => {
    let p = parsed.get(f);
    if (!p) {
      p = parsePage(PAGES[f].url, body(f), TITLE);
      parsed.set(f, p);
    }
    return p;
  };
  const step = (f: string, goal: Goal) => {
    const p = page(f);
    return adapter.next(goal, p, adapter.classify(p));
  };
  const out = (f: string) => {
    const p = page(f);
    return adapter.logout!(p, adapter.classify(p));
  };
  /** The real pages stand in for synthetic/ through the host, so the engine runs as it did. */
  const canaraRig = (sc: CanaraScenario = {}) => {
    const r = adapterRig({ adapter, host: (c) => canaraHost(c, { ...sc, capture: dir }), logins: [canaraLogin()] });
    canaraPerson(r.clock, r.host);
    return r;
  };

  it('holds every page this test knows, and no other', () => {
    expect(files.sort()).toEqual(Object.keys(PAGES).sort());
    expect(fs.statSync(path.join(dir, NOTES)).isFile()).toBe(true);
  });

  it('were scrubbed: no page holds a long digit run that is not zeros, or a date that is not 0000', () => {
    const all = [...files, NOTES];
    expect(all.length).toBeGreaterThan(10);
    for (const f of all) {
      const text = body(f);
      // Counts only: a failure says which file and which check, never what the file holds.
      const long = (text.match(/[0-9]{9,}/g) ?? []).filter((d) => /[1-9]/.test(d));
      const dated = (text.match(/\b[0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4}\b/g) ?? []).filter((d) => !/ 0000$/.test(d));
      expect([f, long.length, dated.length]).toEqual([f, 0, 0]);
    }
  });

  for (const [f, want] of Object.entries(PAGES)) {
    it(`${f} reads as ${want.view}/${want.layout}`, () => {
      const loaded: LoadedFixture = { ...want, html: body(f) };
      // The check names only: a failure never prints what a real page holds.
      expect(checkFixture(adapter, loaded).map((p) => p.split(':')[0])).toEqual([]);
    });
  }

  describe('Canara end to end (user_types)', { timeout: 30_000 }, () => {
    it('the pages whose amounts and counts read 0 are refused: nothing is saved', async () => {
      const r = canaraRig({ accounts: 'synthetic/mobile-account-summary.html', deposits: 'synthetic/mobile-account-summary-term-deposits.html' });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=failed(layout_changed)', 'read:deposits=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      expect(r.host.currentUrl).toBe(CANARA.loggedOut);
    });
  });

  describe('Canara page by page', () => {
    it('Canara keeps over thirty hidden notices in every page: none of them is a dialog', () => {
      expect(step('real/mobile-landing.html', readBalances)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
      expect(step('real/mobile-account-summary.html', readBalances)).toEqual({ type: 'ready' });
    });

    it('reaches the Account Summary through the side menu, one tap at a time', () => {
      expect(step('real/mobile-landing.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menu, label: 'Menu' });
      expect(step('real/mobile-phone-menu-open-landing.html', readDeposits)).toEqual({ type: 'click', selector: SEL.menuSummary, label: 'Account summary' });
    });

    it('opens Accounts & Services first when it is closed', () => {
      const html = body('real/mobile-phone-menu-open-landing.html').replace(/(alt="Accounts &amp; Services"[^>]*aria-expanded=)"true"/, '$1"false"');
      const p = parsePage(CANARA.menu, html, TITLE);
      // Close the group the way Canara draws it: its items hidden.
      const leaf = p.doc.querySelector(SEL.menuSummary)!;
      leaf.closest('ul')!.setAttribute('style', 'display: none;');
      expect(adapter.next(readBalances, p, adapter.classify(p))).toEqual({ type: 'click', selector: SEL.menuAccounts, label: 'Accounts and services' });
    });

    it('stops on a page it does not know, and taps nothing on it', () => {
      for (const f of ['real/account-summary.html', 'real/mobile-phone-menu-open.html']) {
        expect(step(f, { kind: 'login' })).toEqual({ type: 'blocked', reason: 'unknown_page' });
        expect(step(f, readBalances)).toEqual({ type: 'blocked', reason: 'unknown_page' });
        expect(out(f)).toBeNull();
      }
    });

    it('the wide page has no phone Menu button: the read stops there', () => {
      // After the app notice, the wide landing page is home, but the reader reads only the phone layout.
      const html = body('real/landing-app-qr.html').replace(/id="corpAppDownloadQRRetail" style="display:flex;"/, 'id="corpAppDownloadQRRetail"');
      const p = parsePage(CANARA.home, html, TITLE);
      expect(adapter.next(readBalances, p, adapter.classify(p))).toEqual({ type: 'blocked', reason: 'unknown_page' });
    });

    it('a shown notice that asks for a password is a security prompt, even with no warning words', () => {
      const html = body('real/mobile-landing.html').replace(
        '</body>',
        '<div class="modal-window" id="x" style="display:flex;"><div role="dialog"><p>Enter it again</p><input type="password"></div></div></body>',
      );
      const p = parsePage(CANARA.home, html, TITLE);
      expect(adapter.classify(p).view).toBe('security_prompt');
      expect(adapter.next(readBalances, p, adapter.classify(p))).toEqual({ type: 'blocked', reason: 'security_prompt' });
      expect(adapter.logout!(p, adapter.classify(p))).toBeNull();
    });

    it('leaves the CAPTCHA, the OTP and the login page to the person', () => {
      expect(step('real/login-otp.html', { kind: 'login' })).toEqual({ type: 'needs_user', kind: 'otp' });
      expect(step('real/login.html', { kind: 'login' })).toEqual({ type: 'needs_user', kind: 'login' });
      // During a read, the login page again: the engine fails the step as session_lost.
      expect(step('real/after-back.html', readBalances)).toEqual({ type: 'needs_user', kind: 'login' });
    });

    it("logs out by the header's Logout, and taps nothing on the logged-out page", () => {
      expect(out('real/mobile-landing.html')).toEqual({ type: 'click', selector: SEL.logout, label: 'Log out' });
      expect(out('real/mobile-logged-out.html')).toBeNull();
      expect(out('real/login.html')).toBeNull();
    });

    it('the logged-out page during a read means the session is over', () => {
      expect(step('real/mobile-logged-out.html', readBalances)).toEqual({ type: 'blocked', reason: 'session_lost' });
    });

    it('every label it gives an action is in its own label list', () => {
      const labels = new Set(adapter.actionLabels);
      for (const f of ['real/mobile-landing.html', 'real/mobile-phone-menu-open-landing.html']) {
        for (const goal of [readBalances, readDeposits]) {
          const a = step(f, goal) as { label?: string };
          if (a.label) expect(labels.has(a.label)).toBe(true);
        }
        const o = out(f) as { label?: string } | null;
        if (o?.label) expect(labels.has(o.label)).toBe(true);
      }
    });
  });
});
