/**
 * Groww's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from GROWW_CAPTURE_DIR, for example:
 *
 *   GROWW_CAPTURE_DIR=~/repo/groww-capture npx vitest run lib/refresh/__tests__/groww-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file. These scrub checks run before anything else reads the pages.
 * The pages' digits are scrubbed to zeros and their names masked (AAAA, keeping kind words such as
 * ETF, GOLD and NIFTY), so the reader must refuse every list here; what is checked is that it finds
 * each page, control and row where it expects them.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describeLocalCapture, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';
import { parsePage } from '../testing/fixture-harness';
import { fundRows, growwAdapter, growwStockKind, holdsEmail, stockRows, GROWW_BLOCKERS, GROWW_SEL, type GrowwSection } from '../adapters/groww';
import { isRendered } from '../dom';
import type { View } from '../types';

/** Style bodies are dropped first: captured pages carry megabytes of inline CSS and no address. */
const withoutStyles = (html: string) => html.replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2');

const G = 'https://groww.in';

/** What each captured page must read as, and the reader's next step towards each part ('-' for none). */
interface Want {
  url: string;
  view: View;
  stocks?: string;
  funds?: string;
  /** A list page at current values: every row on it must read. */
  list?: boolean;
}
const WANT: Record<string, Want> = {
  'mobile/groww-landing.html': { url: `${G}/`, view: 'login' },
  'mobile/groww-login.html': { url: `${G}/login`, view: 'login' },
  'mobile/login-state-10.html': { url: `${G}/login/enter`, view: 'login' },
  'mobile/login-state-11.html': { url: `${G}/stocks/user/explore`, view: 'home', stocks: GROWW_SEL.dashboardTab, funds: GROWW_SEL.barFunds },
  'mobile/groww-home-stocks-explore.html': { url: `${G}/stocks/user/explore`, view: 'home', stocks: GROWW_SEL.dashboardTab, funds: GROWW_SEL.barFunds },
  'mobile/groww-stocks-holdings.html': { url: `${G}/stocks/user/investments`, view: 'accounts', stocks: 'ready', funds: GROWW_SEL.barFunds, list: true },
  // The scrub turned this column's "1D" into "0D", a label the reader does not know, so it stops.
  'mobile/groww-stocks-holdings.col-market-price.html': { url: `${G}/stocks/user/investments`, view: 'accounts', stocks: 'blocked', funds: GROWW_SEL.barFunds },
  'mobile/groww-stocks-holdings.col-returns.html': { url: `${G}/stocks/user/investments`, view: 'accounts', stocks: GROWW_SEL.stockSwitch, funds: GROWW_SEL.barFunds },
  'mobile/groww-mf-holdings.html': { url: `${G}/mutual-funds/user/dashboard`, view: 'accounts', stocks: GROWW_SEL.barStocks, funds: GROWW_SEL.fundSwitch },
  'mobile/groww-mf-holdings.col-xirr.html': { url: `${G}/mutual-funds/user/dashboard`, view: 'accounts', stocks: GROWW_SEL.barStocks, funds: GROWW_SEL.fundSwitch },
  'mobile/groww-mf-holdings.col-returns.html': { url: `${G}/mutual-funds/user/dashboard`, view: 'accounts', stocks: GROWW_SEL.barStocks, funds: GROWW_SEL.fundSwitch },
  'mobile/groww-mf-holdings.col-current-invested.html': { url: `${G}/mutual-funds/user/dashboard`, view: 'accounts', stocks: GROWW_SEL.barStocks, funds: 'ready', list: true },
  'mobile/groww-account-menu.html': { url: `${G}/dashboard/profile`, view: 'unknown' },
  'mobile/groww-account-details.html': { url: `${G}/user/profile/basic-details`, view: 'unknown' },
};
// The email and password steps share /login; the OTP has its own route.
for (let i = 1; i <= 5; i++) WANT[`mobile/login-state-0${i}.html`] = { url: `${G}/login`, view: 'login' };
for (let i = 6; i <= 9; i++) WANT[`mobile/login-state-0${i}.html`] = { url: `${G}/login/device-register`, view: 'login' };

function step(section: GrowwSection, page: ReturnType<typeof parsePage>): string {
  const a = growwAdapter.next({ kind: 'read', target: { kind: 'holdings', section } }, page, growwAdapter.classify(page));
  return a.type === 'click' ? a.selector : a.type;
}

describeLocalCapture('GROWW_CAPTURE_DIR', 'Groww real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0 || holdsEmail(f));
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    const leaks = scrubLeaks(html);
    if (holdsEmail(withoutStyles(html))) leaks.push('email');
    expect(leaks).toEqual([]);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const leaks = notesLeaks(text, file.endsWith('.json') ? 'json' : 'notes');
    if (holdsEmail(text)) leaks.push('email');
    expect(leaks).toEqual([]);
  });

  const pages = Object.keys(WANT).filter((f) => fs.existsSync(path.join(dir, 'real', f)));
  const load = (f: string) => parsePage(WANT[f].url, fs.readFileSync(path.join(dir, 'real', f), 'utf8'));

  it('holds the pages the reader is checked on', () => {
    expect(pages.length).toBe(Object.keys(WANT).length);
  });

  it.each(pages)('%s reads as the capture says, with the reader stepping as planned', (f) => {
    const w = WANT[f];
    const page = load(f);
    expect(growwAdapter.classify(page)).toEqual({ view: w.view, layout: 'mobile' });
    if (w.view === 'login') expect(growwAdapter.urlState(w.url)).toBe('pre_login');
    if (w.view === 'home' || w.view === 'accounts') expect(growwAdapter.urlState(w.url)).toBe('post_login');
    if (w.stocks !== undefined) expect(step('stocks', page)).toBe(w.stocks);
    if (w.funds !== undefined) expect(step('funds', page)).toBe(w.funds);
  });

  it.each(pages.filter((f) => WANT[f].view !== 'login'))('%s: nothing a blocker matches is drawn', (f) => {
    const doc = load(f).doc;
    const drawn = GROWW_BLOCKERS.flatMap((b) => Array.from(doc.querySelectorAll(b))).filter(isRendered);
    expect(drawn.length).toBe(0);
  });

  it.each(pages.filter((f) => WANT[f].list))('%s: the list reads as captured, and the zeroed values are refused', (f) => {
    const page = load(f);
    const funds = f.includes('mf-');
    const t = funds ? fundRows(page.doc) : stockRows(page.doc);
    expect(t).not.toBeNull();
    // Every row on the page reads: the count of row elements, not a count kept in git.
    const shown = page.doc.querySelectorAll(funds ? GROWW_SEL.fundRow : GROWW_SEL.stockRow).length;
    expect(shown).toBeGreaterThan(0);
    expect(t!.rows.length).toBe(shown);
    // Counts and totals are scrubbed to zeros: they read, but do not match the rows.
    expect(t!.count).toMatch(/^\(0+\)$/);
    expect(t!.total).toMatch(/^\u20b9[0,]+$/);
    for (const r of t!.rows) {
      expect(r.name).toMatch(/[A-Z]/);
      expect(r.value).toMatch(funds ? /^\u20b9[0,]+$/ : /^\u20b9[0,]+\.00$/);
      if (!funds) {
        expect(r.units).toMatch(/^0+$/);
        expect(growwStockKind(r.name)).not.toBeNull();
      }
    }
    const got = growwAdapter.extractHoldings(page, { kind: 'holdings', section: funds ? 'funds' : 'stocks' });
    expect(got.map((h) => h.ref)).toEqual(['unreadable']);
  });
});
