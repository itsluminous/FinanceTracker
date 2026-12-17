/**
 * Protean's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from NPS_CAPTURE_DIR, for example:
 *
 *   NPS_CAPTURE_DIR=~/repo/nps-capture npx vitest run lib/refresh/__tests__/protean-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file. Each check runs the reader's own functions on a real page.
 */
import * as fs from 'fs';
import * as path from 'path';
import { proteanAdapter, readHoldingPage, PROTEAN_SEL as SEL } from '../adapters/protean';
import { parsePage } from '../testing/fixture-harness';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';
import type { View } from '../types';

/** Digits 1 to 9 in page text: a scrubbed page shows every number as zeros. */
function textHasDigits(html: string): boolean {
  const doc = new DOMParser().parseFromString(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ''), 'text/html');
  return /[1-9]/.test(doc.body?.textContent ?? '');
}

const O = 'https://cra.nps-proteantech.in/CRA';
/** Each real page by the capture's own file name: the URL it was saved from and what it must read as. */
const PAGES: Record<string, { url: string; view: View }> = {
  'real/desktop/login.html': { url: `${O}/`, view: 'login' },
  'real/mobile/login-mobile-ua-1366.html': { url: `${O}/`, view: 'login' },
  'real/mobile/login-mobile-ua-390.html': { url: `${O}/`, view: 'login' },
  'real/desktop/login-state-01.html': { url: `${O}/`, view: 'login' },
  'real/desktop/landing.html': { url: `${O}/LogonPwdSuccess.do`, view: 'home' },
  'real/desktop/login-state-02.html': { url: `${O}/LogonPwdSuccess.do`, view: 'home' },
  'real/desktop/menu-account-statement-hover.html': { url: `${O}/LogonPwdSuccess.do`, view: 'home' },
  'real/mobile/landing.html': { url: `${O}/LogonHome.do?ID=X`, view: 'home' },
  'real/mobile/menu-account-statement-hover.html': { url: `${O}/LogonHome.do?ID=X`, view: 'home' },
  'real/desktop/holding.html': { url: `${O}/SOTAccountDetails.do?ID=X`, view: 'accounts' },
  'real/mobile/holding.html': { url: `${O}/SOTAccountDetails.do?ID=X`, view: 'accounts' },
  'real/mobile/holding-by-click.html': { url: `${O}/SOTAccountDetails.do?ID=X`, view: 'accounts' },
  'real/mobile/logged-out.html': { url: `${O}/Log-Off.do?ID=X`, view: 'unknown' },
  'real/mobile/after-back.html': { url: `${O}/`, view: 'login' },
};
/** A fragment, not a page: the location notice on its own. */
const NOT_A_PAGE = ['real/desktop/location-popup.html'];

const READ = { kind: 'read', target: { kind: 'holdings' } } as const;

/**
 * The real Tier I table with made-up numbers in place of its zeros, in memory only: each row gets
 * units and a NAV, its amount and value are units times NAV, and the Total row their sums. The real
 * page's every number reads 0, so this is the only way its structure meets the value checks.
 */
function withMadeUpNumbers(doc: Document): number {
  const table = Array.from(doc.querySelectorAll('table.table-newnorow')).find((t) => /Account Summary For Current Schemes/.test(t.textContent ?? ''));
  if (!table) return 0;
  const rows = Array.from(table.querySelectorAll('tr')).filter((tr) => tr.querySelectorAll('td.tabledetails4').length === 8);
  let units = 0;
  let paise = 0;
  const fmt = (n: number, d: number) => n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
  rows.forEach((tr, i) => {
    const u = 1000 * (i + 1);
    const nav = 20 + i;
    const v = u * nav * 100;
    const cells = tr.querySelectorAll('td');
    const set = (k: number, s: string) => (cells[k].textContent = ` ${s} `);
    set(1, fmt(u, 4));
    set(3, fmt(u, 4));
    set(4, fmt(nav, 4));
    set(5, fmt(v / 100, 2));
    set(7, fmt(v / 100, 2));
    units += u;
    paise += v;
  });
  const total = Array.from(table.querySelectorAll('tr')).find((tr) => tr.firstElementChild?.textContent?.trim() === 'Total');
  const b = total?.querySelectorAll('b') ?? [];
  if (b.length !== 3) return 0;
  b[0].textContent = fmt(units, 4);
  b[1].textContent = fmt(paise / 100, 2);
  b[2].textContent = fmt(paise / 100, 2);
  return rows.length;
}

describeLocalCapture('NPS_CAPTURE_DIR', 'Protean real pages (local capture)', (dir) => {
  const files = htmlFiles(dir);
  const page = (f: string) => parsePage(PAGES[f]?.url ?? `${O}/`, fs.readFileSync(path.join(dir, f), 'utf8'));

  it('holds every page this test knows, and no other', () => {
    expect(files.sort()).toEqual([...Object.keys(PAGES), ...NOT_A_PAGE].sort());
  });

  for (const f of files) {
    it(`${f} shows no digit 1 to 9 in its text`, () => {
      expect(textHasDigits(fs.readFileSync(path.join(dir, f), 'utf8'))).toBe(false);
    });
  }

  for (const [f, want] of Object.entries(PAGES)) {
    it(`${f} reads as ${want.view}`, () => {
      const p = page(f);
      expect(proteanAdapter.classify(p).view).toBe(want.view);
      expect(proteanAdapter.urlState(p.url)).toBe(want.view === 'login' || want.view === 'unknown' ? 'pre_login' : 'post_login');
    });
  }

  it('the first page after login: the reader taps the location notice\'s Cancel, and nothing else', () => {
    const p = page('real/desktop/landing.html');
    const a = proteanAdapter.next(READ, p, proteanAdapter.classify(p));
    expect(a).toMatchObject({ type: 'click', selector: SEL.locationCancel });
    expect(p.doc.querySelectorAll(SEL.locationCancel)).toHaveLength(1);
    expect(proteanAdapter.blockers.some((b) => p.doc.querySelector(b))).toBe(true);
    expect(((a as { blockers?: readonly string[] }).blockers ?? ['x']).some((b) => p.doc.querySelector(b))).toBe(false);
    expect(proteanAdapter.logout!(p, proteanAdapter.classify(p))).toBeNull();
  });

  it('the home without the notice: the reader taps Holding Statement, which the menu has once', () => {
    const p = page('real/mobile/landing.html');
    expect(proteanAdapter.next(READ, p, proteanAdapter.classify(p))).toMatchObject({ type: 'click', selector: SEL.holdingLink });
    expect(proteanAdapter.blockers.some((b) => p.doc.querySelector(b))).toBe(false);
    expect(proteanAdapter.logout!(p, proteanAdapter.classify(p))).toMatchObject({ selector: SEL.logout });
  });

  it('the holding page as captured (every number 0) is refused whole', () => {
    for (const f of ['real/desktop/holding.html', 'real/mobile/holding.html', 'real/mobile/holding-by-click.html']) {
      const p = page(f);
      expect(proteanAdapter.next(READ, p, proteanAdapter.classify(p))).toEqual({ type: 'ready' });
      expect(readHoldingPage(p.doc)).toBeNull();
      expect(proteanAdapter.extractHoldings(p, { kind: 'holdings' }).some((h) => Number.isNaN(h.valuePaise))).toBe(true);
    }
  });

  it('the real holding page with made-up numbers in memory reads one holding per Tier I scheme', () => {
    const p = page('real/mobile/holding.html');
    const n = withMadeUpNumbers(p.doc);
    expect(n).toBeGreaterThan(0);
    const got = readHoldingPage(p.doc);
    expect(got).not.toBeNull();
    expect(got!.length).toBe(n);
    for (const h of got!) {
      expect(h.ref).toMatch(/^t1-[a-z]+-[ecga]$/);
      expect(h.kind).toBe('nps_scheme');
    }
    expect(proteanAdapter.logout!(p, proteanAdapter.classify(p))).toMatchObject({ selector: SEL.logout });
  });
});
