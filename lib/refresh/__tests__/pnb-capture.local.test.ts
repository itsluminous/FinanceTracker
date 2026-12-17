/**
 * PNB's saved pages, checked on kupraki's machine only. They stay in his capture folder (never in
 * git) and this file reads them from PNB_CAPTURE_DIR, for example:
 *
 *   PNB_CAPTURE_DIR=~/repo/pf-fixtures-capture/pnb npx vitest run lib/refresh/__tests__/pnb-capture.local.test.ts
 *
 * Unset, everything here is skipped, so CI and every other machine run none of it. The folder is
 * only read, never copied or written. Failures name the file and the check only, never page text,
 * and no value from these pages is written down here.
 *
 * What it checks is what the committed tests checked on these pages before they were replaced by
 * the hand-written ones in __fixtures__/pnb/synthetic:
 * - no blocker selector matches anything on the landing or User ID page (dom-rendered.test.ts);
 * - the User ID page served at the login URL makes the engine type the User ID, and nothing else
 *   (the control case of pnb-maintenance-redirect.test.ts);
 * - the pages the PnbScenario modes serve (the menu bar, and the logged-in dashboard, Account
 *   Summary, Term Deposit details and logged-out pages) carry the structure those modes rely on.
 * There is nothing from expected.json to check: every entry there was already synthetic.
 */
import * as fs from 'fs';
import * as path from 'path';
import { pnbAdapter, summaryLink } from '../adapters/pnb';
import { FakeHost, fixedSecrets } from '../testing/fake-host';
import { adapterRig, fills } from '../testing/adapter-rig';
import { checkFixture, parsePage } from '../testing/fixture-harness';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';
import { blockNetwork } from '../testing/network-guard';
import { pnbLogin, SEL } from '../testing/pnb-scenario';
import type { UrlState } from '../adapter';
import type { Layout, View } from '../types';

blockNetwork();

const LANDING = 'https://ibanking.pnb.bank.in';
const RETAIL = 'https://iretail.pnb.bank.in';
const AUTH = `${RETAIL}/corp/AuthenticationController`;
const APP = `${RETAIL}/corp/Finacle`;

/**
 * Each saved page by the capture's own file name: the URL it was saved from (real.json; the
 * logged-in pages record none, and their links are relative, so they are taken to be under /corp/
 * as the scenario serves them) and what the adapter must read it as.
 */
const PAGES: Record<string, { url: string; view: View; layout: Layout; state: UrlState }> = {
  'real/landing.html': { url: `${LANDING}/`, view: 'login', layout: 'desktop', state: 'pre_login' },
  'real/login-userid.html': { url: pnbAdapter.loginUrl as string, view: 'login', layout: 'desktop', state: 'pre_login' },
  'real/login-password.html': { url: AUTH, view: 'login', layout: 'desktop', state: 'pre_login' },
  'real/home-menu.html': { url: `${APP}?fx=home`, view: 'home', layout: 'desktop', state: 'post_login' },
  'real/logged-in-landing.html': { url: `${APP}?fx=home`, view: 'home', layout: 'desktop', state: 'post_login' },
  'real/logged-in-account-summary.html': { url: `${APP}?fx=summary`, view: 'accounts', layout: 'desktop', state: 'post_login' },
  'real/logged-in-term-deposit-details.html': { url: `${APP}?fx=fd`, view: 'detail', layout: 'desktop', state: 'post_login' },
  'real/logged-in-logged-out.html': { url: `${APP}?fx=logged-out`, view: 'unknown', layout: 'desktop', state: 'post_login' },
};

/**
 * The pages whose numbers the capture's scrub replaced one for one (the logged-in session): their
 * dates and account numbers read as zeros, their amounts as a stand-in amount. The check below is
 * that each still has the SHAPE the reader needs, never what it says.
 */
const SCRUBBED = [
  'real/logged-in-landing.html',
  'real/logged-in-account-summary.html',
  'real/logged-in-term-deposit-details.html',
  'real/logged-in-logged-out.html',
];

const READ = { kind: 'read', target: { kind: 'balances' } } as const;
/** The last 4 of an account, however the capture's scrub wrote the rest of the number. */
const LAST4 = /^\d{4}$/;
/** A Finacle menu link with a token of some kind. Asked as a yes or no, so no URL is ever printed. */
const isMenuLink = (url: string | null): boolean => /^https:\/\/iretail\.pnb\.bank\.in\/corp\/Finacle\?bwayparam=.+$/.test(url ?? '');

/** A page the scrub went through holds no session token left to leak. */
function hasLiveToken(html: string): boolean {
  return /bwayparam=(?!TOKEN\b)[^"'&\s]+/.test(html);
}

describeLocalCapture('PNB_CAPTURE_DIR', 'PNB saved pages (local capture)', (dir) => {
  const files = htmlFiles(dir);
  const html = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  const page = (f: string) => parsePage(PAGES[f].url, html(f));
  const classify = (f: string) => pnbAdapter.classify(page(f));

  it('holds every page this test knows, and no other, beside its manifest', () => {
    expect(files).toEqual(Object.keys(PAGES).sort());
    expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(true);
  });

  for (const [f, want] of Object.entries(PAGES)) {
    it(`${f} reads as ${want.view}/${want.layout}`, () => {
      expect(checkFixture(pnbAdapter, { file: f, url: want.url, view: want.view, layout: want.layout, html: html(f) })).toEqual([]);
      expect(pnbAdapter.urlState(want.url)).toBe(want.state);
    });
  }

  for (const f of SCRUBBED) {
    it(`${f} carries no session token`, () => {
      expect(hasLiveToken(html(f))).toBe(false);
    });
  }

  // What dom-rendered.test.ts checked here: a page PNB serves before login trips no blocker.
  it('no blocker selector matches anything on the landing or User ID page', () => {
    for (const f of ['real/landing.html', 'real/login-userid.html']) {
      const d = page(f).doc;
      // Mapped to tag and id: a failure names the element, never what the page says.
      expect(pnbAdapter.blockers.flatMap((b) => Array.from(d.querySelectorAll(b))).map((e) => `${e.tagName}#${e.id}`)).toEqual([]);
    }
  });

  it('the landing page offers only links: the engine will not guess which one to follow', () => {
    const p = page('real/landing.html');
    expect(pnbAdapter.next({ kind: 'login' }, p, classify('real/landing.html'))).toEqual({ type: 'blocked', reason: 'unknown_page' });
    expect(p.doc.querySelectorAll(`a[href*="//iretail.pnb.bank.in/corp/AuthenticationController"]`).length).toBeGreaterThan(0);
  });

  it('the User ID page asks for the User ID alone, the password page for the password and CAPTCHA', () => {
    const uid = page('real/login-userid.html');
    expect(pnbAdapter.loginForm(uid, classify('real/login-userid.html'))).toEqual({ username: SEL.userId, submit: SEL.userIdSubmit });
    const pw = page('real/login-password.html');
    expect(pnbAdapter.loginForm(pw, classify('real/login-password.html'))).toMatchObject({
      password: SEL.password,
      submit: SEL.loginSubmit,
      captcha: { input: SEL.captcha, length: 6 },
    });
  });

  // The control case of pnb-maintenance-redirect.test.ts, on the page PNB served.
  it('the User ID page served at the login URL makes the engine type the User ID, and nothing else', async () => {
    const r = adapterRig({
      adapter: pnbAdapter,
      host: (clock) =>
        new FakeHost({
          pages: { [pnbAdapter.loginUrl as string]: { html: html('real/login-userid.html'), title: 'PNB' } },
          // Recognisable if a credential ever leaks into a log or a saved value.
          secrets: fixedSecrets({ 'pnb-1': { username: 'USER-SENTINEL', password: 'PASS-SENTINEL' } }),
          clock,
        }),
      logins: [pnbLogin('pnb-1')],
    });
    await r.run();
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([pnbAdapter.loginUrl]);
    expect(fills(r.host)[0]).toBe(SEL.userId);
    expect(r.sink.saves.length).toBe(0);
  });

  // The pages PnbScenario's menuBarHome and fullLoggedIn modes serve.
  it('the menu bar: the Account Summary item is a link the reader follows instead of clicking', () => {
    const f = 'real/home-menu.html';
    const p = page(f);
    const link = summaryLink(p.doc, p.url);
    expect(isMenuLink(link)).toBe(true);
    const next = pnbAdapter.next(READ, p, classify(f)) as { type: string; url?: string; label?: string };
    expect({ type: next.type, label: next.label, toTheLink: next.url === link }).toEqual({ type: 'navigate', label: 'Account Summary', toTheLink: true });
    expect(p.doc.querySelectorAll(SEL.summaryItem).length).toBe(1);
  });

  it('the dashboard: the reader heads for Account Summary by its link, and can log out', () => {
    const f = 'real/logged-in-landing.html';
    const p = page(f);
    const c = classify(f);
    expect(isMenuLink(summaryLink(p.doc, p.url))).toBe(true);
    expect((pnbAdapter.next(READ, p, c) as { type: string; label?: string }).label).toBe('Account Summary');
    expect(pnbAdapter.logout!(p, c)).toEqual({ type: 'click', selector: SEL.logout, label: 'Logout' });
  });

  it('the Account Summary: two operative rows to read, and the two Term Deposit rows the scenario opens', () => {
    const f = 'real/logged-in-account-summary.html';
    const p = page(f);
    expect(pnbAdapter.next(READ, p, classify(f))).toEqual({ type: 'ready' });
    const balances = pnbAdapter.extractHoldings(p, { kind: 'balances' });
    expect(balances).toHaveLength(2);
    // Shapes only, so a failure never carries a number off the page: the amounts are the
    // scrub's stand-in anyway, and what counts is that each was read at all.
    expect(balances.map((h) => ({ ref: LAST4.test(h.ref), kind: h.kind, read: Number.isInteger(h.valuePaise) }))).toEqual([
      { ref: true, kind: 'savings', read: true },
      { ref: true, kind: 'savings', read: true },
    ]);
    const rows = pnbAdapter.detailReaders!.deposits!.list(p, { kind: 'deposits' });
    expect(rows.map((d) => ({ ref: d.ref, last4: LAST4.test(d.last4 ?? ''), read: Number.isInteger(d.valuePaise) }))).toEqual([
      { ref: '2', last4: true, read: true },
      { ref: '3', last4: true, read: true },
    ]);
    for (const d of rows) {
      expect(pnbAdapter.detailReaders!.deposits!.open(p, d.ref)).toEqual({ type: 'click', selector: `[id="HREF_AccountSummaryFG.ACCOUNT_NAME_ARRAY[${d.ref}]"]`, label: 'Open deposit' });
    }
  });

  it("the Term Deposit details: its own number, Deposit Amount and maturity date read, and Back is the next step", () => {
    const f = 'real/logged-in-term-deposit-details.html';
    const p = page(f);
    const detail = pnbAdapter.detailReaders!.deposits!.read(p);
    expect({
      last4: LAST4.test(detail.last4 ?? ''),
      maturityDate: /^\d{4}-\d{2}-\d{2}$/.test(detail.maturityDate),
      amount: Number.isInteger(detail.amountPaise),
    }).toEqual({ last4: true, maturityDate: true, amount: true });
    expect(pnbAdapter.next(READ, p, classify(f))).toEqual({ type: 'click', selector: SEL.back, label: 'Back' });
  });

  it('the page after Logout has no menu and no Logout of its own, and is not PNB\'s session-expired page', () => {
    const f = 'real/logged-in-logged-out.html';
    const p = page(f);
    const c = classify(f);
    expect(pnbAdapter.logout!(p, c)).toBeNull();
    // 'unknown' with no session-expired wording: the engine stops rather than calling the session lost.
    expect(pnbAdapter.next(READ, p, c)).toEqual({ type: 'blocked', reason: 'unknown_page' });
  });
});
