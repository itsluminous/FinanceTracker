/**
 * Zerodha's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from ZERODHA_CAPTURE_DIR, for example:
 *
 *   ZERODHA_CAPTURE_DIR=~/repo/zerodha-capture npx vitest run lib/refresh/__tests__/zerodha-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file. The pages' numbers and ISINs are scrubbed to zeros, so the reader
 * must refuse every holdings page here; what is checked is that it finds each page, control and
 * cell where it expects them.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describeLocalCapture, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';
import { parsePage } from '../testing/fixture-harness';
import { holdingsCells, holdsClientId, readKiteHoldings, zerodhaAdapter, zerodhaKind, ZERODHA_BLOCKERS, ZERODHA_SEL } from '../adapters/zerodha';
import { isRendered } from '../dom';
import type { Layout, View } from '../types';

/** Style bodies are dropped first: captured pages carry megabytes of inline CSS and no client ID. */
const withoutStyles = (html: string) => html.replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2');

const K = 'https://kite.zerodha.com';
const LOGIN = `${K}/`;

/** What each captured page must read as. File names are the capture's own (NOTES.md, section 2). */
interface Want {
  url: string;
  view: View;
  layout: Layout;
  /** The reader's next step on a read, as a selector it clicks, or 'ready', 'blocked', 'needs_user'. */
  read?: string;
  /** The first logout click, or null for none. */
  logout?: string | null;
}
const WANT: Record<string, Want> = {
  'desktop/kite-login.html': { url: LOGIN, view: 'login', layout: 'mobile' },
  'mobile/login-mobile-ua-1366.html': { url: LOGIN, view: 'login', layout: 'mobile' },
  'mobile/login-mobile-ua-390.html': { url: LOGIN, view: 'login', layout: 'mobile' },
  'mobile/kite-logged-out.html': { url: `${K}/#loggedout`, view: 'login', layout: 'mobile', logout: null },
  'mobile/kite-after-back.html': { url: `${K}/?next=X`, view: 'login', layout: 'mobile' },
  'desktop/kite-dashboard.html': { url: `${K}/dashboard`, view: 'login', layout: 'desktop', read: 'blocked', logout: null },
  'desktop/kite-holdings-equity.html': { url: `${K}/holdings/equity`, view: 'login', layout: 'desktop', read: 'blocked', logout: null },
  'desktop/kite-holdings-mutualfund.html': { url: `${K}/holdings/mutualfund`, view: 'home', layout: 'desktop', read: ZERODHA_SEL.allTab, logout: ZERODHA_SEL.menuButton },
  'desktop/kite-holdings-all.html': { url: `${K}/holdings/all`, view: 'accounts', layout: 'desktop', read: 'ready', logout: ZERODHA_SEL.menuButton },
  'desktop/kite-user-menu.html': { url: `${K}/holdings/all`, view: 'accounts', layout: 'desktop', read: 'ready', logout: ZERODHA_SEL.menuLogout },
  'mobile/kite-dashboard.html': { url: `${K}/dashboard`, view: 'home', layout: 'mobile', read: ZERODHA_SEL.menuButton, logout: ZERODHA_SEL.menuButton },
  'mobile/kite-dashboard-by-click.html': { url: `${K}/dashboard/`, view: 'home', layout: 'mobile', read: ZERODHA_SEL.menuButton, logout: ZERODHA_SEL.menuButton },
  'mobile/kite-holdings-all.html': { url: `${K}/holdings/all`, view: 'accounts', layout: 'mobile', read: 'ready', logout: ZERODHA_SEL.menuButton },
  'mobile/kite-holdings-by-click.html': { url: `${K}/holdings/all`, view: 'accounts', layout: 'mobile', read: 'ready', logout: ZERODHA_SEL.menuButton },
  'mobile/kite-phone-menu.html': { url: `${K}/holdings/all`, view: 'accounts', layout: 'mobile', read: 'ready', logout: ZERODHA_SEL.menuLogout },
};
// The sign-in steps: user ID and password, the app code, the wait, the OTP. The last of each session is the dashboard.
for (let i = 1; i <= 6; i++) WANT[`desktop/login-state-0${i}.html`] = { url: LOGIN, view: 'login', layout: 'mobile' };
for (let i = 1; i <= 7; i++) WANT[`desktop/login2-state-0${i}.html`] = { url: LOGIN, view: 'login', layout: 'mobile' };
WANT['desktop/login-state-07.html'] = { url: `${K}/dashboard`, view: 'login', layout: 'desktop', read: 'blocked' };
WANT['desktop/login2-state-08.html'] = { url: `${K}/dashboard`, view: 'login', layout: 'desktop', read: 'blocked' };

/** A made-up ISIN with a good check digit for each issuer prefix, so a row's symbol can be judged. */
const STAND_IN: Record<string, string> = { INE: 'INEZZ0A01010', INF: 'INFZZ0A01019', IN0: 'IN00ZZ0A0012' };

function verdict(a: ReturnType<typeof zerodhaAdapter.next>): string {
  return a.type === 'click' ? a.selector : a.type;
}

describeLocalCapture('ZERODHA_CAPTURE_DIR', 'Zerodha real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0 || holdsClientId(f));
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    const leaks = scrubLeaks(html);
    if (holdsClientId(withoutStyles(html))) leaks.push('clientId');
    expect(leaks).toEqual([]);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const leaks = notesLeaks(text, file.endsWith('.json') ? 'json' : 'notes');
    if (holdsClientId(text)) leaks.push('clientId');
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
    const c = zerodhaAdapter.classify(page);
    expect([c.view, c.layout]).toEqual([w.view, w.layout]);
    expect(zerodhaAdapter.urlState(w.url)).toBe(w.view === 'login' && !page.doc.querySelector(ZERODHA_SEL.menuButton) ? 'pre_login' : 'post_login');
    if (w.read !== undefined) expect(verdict(zerodhaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, page, c))).toBe(w.read);
    if (w.logout !== undefined) expect(zerodhaAdapter.logout?.(page, c)?.type === 'click' ? (zerodhaAdapter.logout(page, c) as { selector: string }).selector : null).toBe(w.logout);
  });

  it.each(pages.filter((f) => WANT[f].view !== 'login' && WANT[f].layout))('%s: nothing a blocker matches is drawn', (f) => {
    const doc = load(f).doc;
    const drawn = ZERODHA_BLOCKERS.flatMap((b) => Array.from(doc.querySelectorAll(b))).filter(isRendered);
    expect(drawn.length).toBe(0);
  });

  it.each(pages.filter((f) => WANT[f].view === 'accounts'))('%s: the table reads as captured, every row has a kind, and the zeroed values are refused', (f) => {
    const doc = load(f).doc;
    const t = holdingsCells(doc);
    expect(t).not.toBeNull();
    // The heading's count is scrubbed to zeros, so it reads as a count but not as the number of rows.
    expect(t!.count).toMatch(/^\(0+\)$/);
    expect(t!.total).toMatch(/^[0,]+\.00$/);
    expect(t!.rows.length).toBeGreaterThan(0);
    for (const r of t!.rows) {
      expect(r.isin).toMatch(/^IN[EF0]0{9}$/);
      expect(zerodhaKind({ ...r, isin: STAND_IN[r.isin.slice(0, 3)] })).not.toBeNull();
    }
    expect(readKiteHoldings(doc)).toBeNull();
    expect(zerodhaAdapter.extractHoldings(load(f), { kind: 'holdings' })[0].ref).toBe('unreadable');
  });
});
