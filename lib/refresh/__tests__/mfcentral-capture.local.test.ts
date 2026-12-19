/**
 * MF Central's real scrubbed pages, checked on kupraki's machine only. They stay in his capture
 * folder (never in git) and this file reads them from MFCENTRAL_CAPTURE_DIR, for example:
 *
 *   MFCENTRAL_CAPTURE_DIR=~/repo/mfcentral-capture npx vitest run lib/refresh/__tests__/mfcentral-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file. These scrub checks run before anything else reads the pages.
 * The pages' digits are scrubbed to zeros and their names masked (AAAA, keeping kind words such as
 * EQUITY, INDEX and LIQUID), so the reader must refuse every list here; what is checked is that it
 * finds each page, control, card and scheme where it expects them.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describeLocalCapture, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';
import { parsePage } from '../testing/fixture-harness';
import { holdsEmail } from '../adapters/groww';
import { cardsOf, groupPage, groupRef, listGroups, mfcentralAdapter, mfcentralKind, readGroupPage, MFCENTRAL_BLOCKERS, MFCENTRAL_SEL, MFCENTRAL_UNREADABLE } from '../adapters/mfcentral';
import { isRendered } from '../dom';
import type { View } from '../types';

/** Style bodies are dropped first: captured pages carry megabytes of inline CSS and no address. */
const withoutStyles = (html: string) => html.replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2');

const A = 'https://app.mfcentral.com';
const GROUP = `${A}/portal/X/SCRUBBED`;

/** What each captured page must read as, and the reader's next tap towards each list (and a group). */
interface Want {
  url: string;
  view: View;
  soa?: string;
  demat?: string;
  /** A portfolio list of fund house cards. */
  cards?: true;
  /** A fund house page, and whether it is a Demat one. */
  schemes?: true;
  demat_page?: boolean;
  logout?: string;
}
const S = MFCENTRAL_SEL;
const GROUP_FILE = /^mobile\/mfcentral-(?:demat-)?fund-house-schemes-[0-9]{2}\.html$/;
const WANT: Record<string, Want> = {
  'mobile/mfcentral-signin-intro.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/mfcentral-login.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/login-state-01.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/login-state-02.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/login-state-03.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/login-state-04.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/login-state-05.html': { url: `${A}/investor/X`, view: 'login' },
  'mobile/login-state-06.html': { url: `${A}/investor/X`, view: 'login' },
  'wide/mfcentral-login-desktop-ua.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/mfcentral-logged-out.html': { url: `${A}/investor/signin`, view: 'login' },
  'mobile/mfcentral-dashboard.html': { url: `${A}/portal/home`, view: 'home', soa: S.menuButton, demat: S.menuButton, logout: S.profile },
  'mobile/mfcentral-dashboard-popups-closed-by-user.html': { url: `${A}/portal/home`, view: 'home', soa: S.menuButton, demat: S.menuButton },
  'mobile/mfcentral-hamburger-menu.html': { url: `${A}/portal/home`, view: 'home', soa: S.navPortfolio, demat: S.navPortfolio },
  'mobile/mfcentral-account-menu.html': { url: `${A}/portal/home`, view: 'home', soa: '-', demat: '-', logout: S.logout },
  'mobile/mfcentral-more-options-menu.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: '-', demat: '-', logout: '-' },
  'mobile/mfcentral-portfolio-soa-asset-allocation.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: '#portfolio-funds-tabs-tab-2', demat: S.dematTab },
  'mobile/mfcentral-portfolio-asset-class-equity.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: '#portfolio-funds-tabs-tab-2', demat: S.dematTab },
  'mobile/mfcentral-portfolio-asset-class-debt.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: '#portfolio-funds-tabs-tab-2', demat: S.dematTab },
  'mobile/mfcentral-portfolio-asset-class-liquid.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: '#portfolio-funds-tabs-tab-2', demat: S.dematTab },
  'mobile/mfcentral-portfolio-fund-house.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: 'ready', demat: S.dematTab, cards: true, logout: S.profile },
  'mobile/mfcentral-portfolio-demat.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: S.soaTab, demat: 'ready', cards: true },
  'wide/mfcentral-portfolio-fund-house.html': { url: `${A}/portal/portfolio`, view: 'accounts', soa: 'ready', demat: S.dematTab, cards: true },
  'mobile/mfcentral-fund-house-schemes.html': { url: GROUP, view: 'accounts', soa: S.back, demat: S.back, schemes: true },
  'wide/mfcentral-fund-house-schemes-05.html': { url: GROUP, view: 'accounts', soa: S.back, demat: S.back, schemes: true },
};

describeLocalCapture('MFCENTRAL_CAPTURE_DIR', 'MF Central real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0);
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    const html = withoutStyles(fs.readFileSync(path.join(dir, file), 'utf8'));
    expect(scrubLeaks(html)).toEqual([]);
    expect(holdsEmail(html)).toBe(false);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(notesLeaks(text, file.endsWith('.json') ? 'json' : 'notes')).toEqual([]);
    expect(holdsEmail(text)).toBe(false);
  });

  // The fund house pages are found by name, so no count from kupraki's account is kept in git.
  for (const rel of all.map((f) => f.replace(/^real\//, '')).filter((f) => GROUP_FILE.test(f))) {
    WANT[rel] = { url: GROUP, view: 'accounts', soa: S.back, demat: S.back, schemes: true, ...(rel.includes('/mfcentral-demat-') ? { demat_page: true } : { logout: S.profile }) };
  }
  const page = (rel: string) => {
    const html = withoutStyles(fs.readFileSync(path.join(dir, 'real', rel), 'utf8'));
    const first = parsePage(WANT[rel].url, html, 'MFCentral');
    if (!WANT[rel].cards) return first;
    // The count is scrubbed to zeros: put back the number of cards the page draws.
    const n = first.doc.querySelectorAll(S.cards).length;
    return parsePage(WANT[rel].url, html.replace(/>0+ results found</, `>${n} results found<`), 'MFCentral');
  };
  const step = (rel: string, section: 'soa' | 'demat', group?: string) => {
    const p = page(rel);
    const a = mfcentralAdapter.next({ kind: 'read', target: { kind: 'holdings', section, group } }, p, mfcentralAdapter.classify(p));
    return a.type === 'click' ? a.selector : a.type === 'ready' ? 'ready' : '-';
  };
  const present = Object.keys(WANT).filter((rel) => fs.existsSync(path.join(dir, 'real', rel)));

  it('has every page the reader is checked on', () => {
    expect(present.length).toBe(Object.keys(WANT).length);
    const groups = present.filter((r) => GROUP_FILE.test(r));
    expect(groups.some((r) => !r.includes('/mfcentral-demat-'))).toBe(true);
    expect(groups.some((r) => r.includes('/mfcentral-demat-'))).toBe(true);
  });

  /** The signed-in pages captured with a menu open that the reader must not tap through. The profile menu, where Logout is, is not one. */
  const MENU_OPEN = new Set(['mobile/mfcentral-more-options-menu.html']);
  it.each(present.filter((rel) => WANT[rel].view !== 'login'))('%s: a blocker is drawn only where a menu is open', (rel) => {
    const doc = page(rel).doc;
    const drawn = MFCENTRAL_BLOCKERS.flatMap((b) => Array.from(doc.querySelectorAll(b))).filter(isRendered).length;
    if (MENU_OPEN.has(rel)) expect(drawn).toBeGreaterThan(0);
    else expect(drawn).toBe(0);
  });

  it.each(present)('%s reads as the page it is, and the reader taps only what it should', (rel) => {
    const w = WANT[rel];
    const p = page(rel);
    const c = mfcentralAdapter.classify(p);
    expect(c.view).toBe(w.view);
    expect(mfcentralAdapter.urlState(w.url)).toBe(w.view === 'login' && !w.url.includes('/portal/') ? 'pre_login' : 'post_login');
    if (w.soa) expect(step(rel, 'soa')).toBe(w.soa);
    if (w.demat) expect(step(rel, 'demat')).toBe(w.demat);
    if (w.logout) {
      const out = mfcentralAdapter.logout!(p, c);
      expect(out?.type === 'click' ? out.selector : '-').toBe(w.logout);
    }
    // Digits are zeros here, so no page adds up, and no other page holds a list: every read is refused.
    // A fund house whose every scheme reads a bare 0 (folios emptied earlier) holds nothing now.
    const empty = w.schemes !== undefined && groupPage(p.doc)?.schemes.every((x) => /^\u20b90(?:\.00)?$/.test(x.value)) === true;
    expect(mfcentralAdapter.extractHoldings(p, { kind: 'holdings' })).toEqual(empty ? [] : [MFCENTRAL_UNREADABLE]);
  });

  it.each(present.filter((rel) => WANT[rel].cards))('%s shows its fund house cards, and the reader opens each by its key', (rel) => {
    const p = page(rel);
    const cards = cardsOf(p.doc);
    expect(cards?.length).toBe(p.doc.querySelectorAll(S.cards).length);
    expect(cards!.length).toBeGreaterThan(0);
    // The totals are zeros (scrubbed), so the list is refused as a whole.
    expect(listGroups(p.doc)).toBeNull();
    const section = rel.includes('demat') ? 'demat' : 'soa';
    const refs = (cards ?? []).map((c) => groupRef(c.name));
    // Masked names can repeat in the capture; each unique one opens its own card.
    for (const [i, ref] of refs.entries()) {
      if (refs.indexOf(ref) !== refs.lastIndexOf(ref)) continue;
      expect(step(rel, section, ref)).toBe(`${S.cards}:nth-of-type(${i + 1})`);
    }
  });

  it.each(present.filter((rel) => WANT[rel].schemes))('%s shows its schemes, folio and totals where the reader reads them', (rel) => {
    const w = WANT[rel];
    const p = page(rel);
    const g = groupPage(p.doc);
    expect(g).not.toBeNull();
    expect(g!.schemes.length).toBe(p.doc.querySelectorAll(S.schemes).length);
    // An independent mark: every scheme MF Central draws has one Balance Units box.
    const units = Array.from(p.doc.querySelectorAll('div.portfolio-schemes-page h5, div.portfolio-schemes-page h6')).filter((e) => e.textContent?.trim() === 'Balance Units').length;
    expect(g!.schemes.length).toBe(units);
    expect(g!.schemes.length).toBeGreaterThan(0);
    expect(g!.investMore).toBe(w.demat_page ? 0 : g!.schemes.length);
    expect(g!.folio).toMatch(/^0{4,20}$/);
    expect(g!.name).toMatch(/[A-Za-z]/);
    for (const s of g!.schemes) {
      expect(s.value).toMatch(/^\u20b90(?:[0,]*\.00)?$/);
      expect(s.nav).toMatch(/^\u20b9[0,]+\.[0]{2}$/);
      expect(s.units).toMatch(/^0+(?:\.0{2,3})?$/);
      expect(s.asOn).toMatch(/^\( ?As on [A-Z][a-z]+, [A-Z][a-z]+ 0{1,2}, 0{4}\)$/);
    }
    const empty = g!.schemes.every((x) => /^\u20b90(?:\.00)?$/.test(x.value));
    expect(readGroupPage(p.doc, w.demat_page ? 'demat' : 'soa')).toEqual(empty ? [] : null);
    // On its own page, the reader is ready for this group and taps back for any other.
    const here = groupRef(g!.name);
    expect(step(rel, w.demat_page ? 'demat' : 'soa', here)).toBe('ready');
    expect(step(rel, 'soa', 'g0000000000000')).toBe(S.back);
  });

  it('names every captured scheme a kind', () => {
    const kinds: Record<string, number> = {};
    for (const rel of present.filter((r) => WANT[r].schemes && !r.startsWith('wide/') && r !== 'mobile/mfcentral-fund-house-schemes.html')) {
      for (const s of groupPage(page(rel).doc)!.schemes) {
        const k = mfcentralKind(s.assetClass, s.subType, s.name) ?? 'none';
        kinds[k] = (kinds[k] ?? 0) + 1;
      }
    }
    // Each one is equity or debt: none is refused for its kind. The counts stay out of git.
    expect(kinds.none ?? 0).toBe(0);
    expect((kinds.fund_equity ?? 0) + (kinds.fund_debt ?? 0)).toBeGreaterThan(0);
  });
});
