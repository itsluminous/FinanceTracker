/**
 * Tata AIA Life's real scrubbed pages, checked on kupraki's machine only. They stay in the capture folder
 * (never in git) and this file reads them from TATAAIA_CAPTURE_DIR, for example:
 *
 *   TATAAIA_CAPTURE_DIR=~/repo/tataaia-capture npx vitest run lib/refresh/__tests__/tataaia-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file. The login takes an email or a mobile and a date of birth. The
 * shared scrub checks refuse any digit 1 to 9 in page text, so no page holds a date of birth,
 * mobile or policy number. Notes and the manifest may hold sizes and timings, so they are checked
 * for identifiers and also for a day-month-year date (a date of birth written down by hand).
 * Every file is checked for an email address other than the placeholder.
 */
import * as fs from 'fs';
import * as path from 'path';
import { holdsEmail } from '../adapters/groww';
import { kycPopup, ONE_POPUP_BLOCKERS, readCard, tataAiaAdapter, TATA_AIA_SEL } from '../adapters/tata-aia';
import { parsePage } from '../testing/fixture-harness';
import { describeLocalCapture, holdsDayMonthYear, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';

describeLocalCapture('TATAAIA_CAPTURE_DIR', 'Tata AIA Life real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0 || holdsEmail(f) || holdsDayMonthYear(f));
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(scrubLeaks(html)).toEqual([]);
    expect(holdsEmail(html)).toBe(false);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(notesLeaks(text, file.endsWith('.json') ? 'json' : 'notes')).toEqual([]);
    expect(holdsEmail(text)).toBe(false);
    expect(holdsDayMonthYear(text)).toBe(false);
  });

  // The reader on the real pages' structure. Values are zeroed by the scrub, so only shapes are checked.
  const D = 'https://myinsurance.tataaia.com/portfolio/policy/dashboard';
  const L = 'https://myinsurance.tataaia.com/portfolio/login';
  const at = (rel: string, url: string) => parsePage(url, fs.readFileSync(path.join(dir, rel), 'utf8'));
  const has = (rel: string) => fs.existsSync(path.join(dir, rel));

  it.each(['real/mobile/policy-list.html', 'real/mobile/home.html'].filter(has))('%s reads as the policy list, every card as captured', (rel) => {
    const page = at(rel, D);
    expect(tataAiaAdapter.classify(page).view).toBe('accounts');
    const cards = Array.from(page.doc.querySelectorAll(TATA_AIA_SEL.card));
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) expect(readCard(c)).not.toBeNull();
    expect(tataAiaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, page, tataAiaAdapter.classify(page))).toEqual({ type: 'ready' });
  });

  it.each(['real/mobile/home-with-kyc-popup.html', 'real/mobile/policy-list-with-kyc-popup-again.html'].filter(has))('%s: the KYC popup is the captured one, closed with its close icon only', (rel) => {
    const page = at(rel, D);
    expect(kycPopup(page.doc)).not.toBeNull();
    expect(page.doc.querySelectorAll(TATA_AIA_SEL.kycClose)).toHaveLength(1);
    expect(tataAiaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, page, tataAiaAdapter.classify(page))).toMatchObject({ type: 'click', selector: TATA_AIA_SEL.kycClose });
    // The tap's own blockers match nothing here, or the host would refuse it on the real page.
    expect(ONE_POPUP_BLOCKERS.filter((b) => page.doc.querySelector(b))).toEqual([]);
  });

  it.each(['real/mobile/login.html', 'real/mobile/login-state-05.html'].filter(has))('%s reads as the login', (rel) => {
    expect(tataAiaAdapter.classify(at(rel, L)).view).toBe('login');
  });

  it.each(['real/mobile/home.html'].filter(has))('%s: the logout starts with the menu', (rel) => {
    const page = at(rel, D);
    expect(tataAiaAdapter.logout?.(page, tataAiaAdapter.classify(page))).toMatchObject({ type: 'click', selector: TATA_AIA_SEL.menu });
  });

  it.each(['real/mobile/menu-open.html'].filter(has))('%s: the open menu offers Logout', (rel) => {
    const page = at(rel, D);
    expect(tataAiaAdapter.logout?.(page, tataAiaAdapter.classify(page))).toMatchObject({ type: 'click', selector: TATA_AIA_SEL.logout });
  });

  it.each(['real/wide/logout-confirm.html'].filter(has))('%s: the confirmation is answered with Yes', (rel) => {
    const page = at(rel, D);
    expect(tataAiaAdapter.logout?.(page, tataAiaAdapter.classify(page))).toMatchObject({ type: 'click', selector: TATA_AIA_SEL.logoutYes });
    expect(ONE_POPUP_BLOCKERS.filter((b) => page.doc.querySelector(b))).toEqual([]);
  });
});
