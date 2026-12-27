/**
 * KFintech's real pages, checked on kupraki's machine only. They stay in his private folder (never
 * in git) and this file reads them from KFINTECH_CAPTURE_DIR, for example:
 *
 *   KFINTECH_CAPTURE_DIR=~/repo/PersonalFinance-private/kfintech npx vitest run lib/refresh/__tests__/kfintech-capture.local.test.ts
 *
 * Unset, everything here is skipped. The pages are not scrubbed, so every check passes or fails on a
 * yes or a count: failures name the file and the check, never page text or a value, and nothing here
 * writes a file. Each check runs the reader's own functions on a real page.
 */
import * as fs from 'fs';
import * as path from 'path';
import { kfintechAdapter, KFINTECH_SEL as SEL, readDashboard } from '../adapters/kfintech';
import { parsePage } from '../testing/fixture-harness';
import { describeLocalCapture } from '../testing/local-capture';
import type { View } from '../types';

const O = 'https://nps.kfintech.in';
/** Each saved page by the capture's own file name: the URL it was saved from and what it must read as. */
const PAGES: Record<string, { url: string; view: View }> = {
  '01-login.html': { url: `${O}/Login/Login`, view: 'login' },
  '02-otp.html': { url: `${O}/LoginOTPVerify/LoginOTPVerify`, view: 'otp' },
  '03-after-otp.html': { url: `${O}/dashboard/dashboard/`, view: 'accounts' },
  '04-statement.html': { url: `${O}/transactionstatement/holdingstatement/`, view: 'home' },
};

const READ = { kind: 'read', target: { kind: 'holdings' } } as const;

describeLocalCapture('KFINTECH_CAPTURE_DIR', 'KFintech reader on the real pages', (dir) => {
  const load = (file: string) => {
    const at = PAGES[file];
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    return parsePage(at.url, html);
  };
  const present = Object.keys(PAGES).filter((f) => fs.existsSync(path.join(dir, f)));

  it('holds the pages this test knows', () => {
    expect(present).toEqual(Object.keys(PAGES));
  });

  it.each(Object.keys(PAGES))('%s: the URL and the page read as expected, and no popup shows', (file) => {
    const p = load(file);
    const c = kfintechAdapter.classify(p);
    expect(c.view).toBe(PAGES[file].view);
    expect(c.notice).toBeUndefined();
    expect(kfintechAdapter.urlState(p.url)).toBe(file === '01-login.html' || file === '02-otp.html' ? 'pre_login' : 'post_login');
    // The page as saved draws no popup and no overlay, so no act is refused on it.
    expect(kfintechAdapter.blockers.filter((b) => p.doc.querySelector(b) !== null)).toEqual([]);
  });

  it('01-login.html: the PRAN form with its CAPTCHA, each field found once', () => {
    const p = load('01-login.html');
    const form = kfintechAdapter.loginForm(p, kfintechAdapter.classify(p));
    expect(form).not.toBeNull();
    for (const sel of [SEL.username, SEL.password, SEL.loginSubmit, SEL.captchaInput, SEL.captchaImage, SEL.pranChosen]) expect(p.doc.querySelectorAll(sel).length).toBe(1);
    expect(p.doc.querySelectorAll(SEL.panChosen).length).toBe(0);
  });

  it('02-otp.html: the OTP field and Verify; the OTP-sent alert, shown again in memory, is the one OK the reader taps', () => {
    const p = load('02-otp.html');
    const c = kfintechAdapter.classify(p);
    expect(kfintechAdapter.otpForm(p, c)).toEqual({ input: SEL.otpInput, submit: SEL.otpVerify });
    expect(kfintechAdapter.next({ kind: 'login', mode: 'auto' }, p, c)).toEqual({ type: 'needs_user', kind: 'otp' });
    // kupraki pressed OK before the page was saved: draw the same alert open, as sweetalert does.
    const alerts = p.doc.querySelectorAll(SEL.alert);
    expect(alerts.length).toBe(1);
    alerts[0].classList.remove('hideSweetAlert');
    alerts[0].classList.add('showSweetAlert', 'visible');
    alerts[0].setAttribute('style', 'display: block;');
    const overlay = p.doc.querySelector('div.sweet-overlay');
    overlay?.setAttribute('style', 'display: block;');
    const open = kfintechAdapter.classify(p);
    expect(open.view).toBe('otp');
    expect(kfintechAdapter.otpForm(p, open)).toBeNull();
    const next = kfintechAdapter.next({ kind: 'login', mode: 'auto' }, p, open);
    expect(next).toMatchObject({ type: 'click', selector: SEL.alertOk });
    expect(p.doc.querySelectorAll(SEL.alertOk).length).toBe(1);
    // Every other act is refused while it shows; the OK's own list lets that alert through.
    expect(kfintechAdapter.blockers.some((b) => p.doc.querySelector(b) !== null)).toBe(true);
    expect(((next as { blockers?: readonly string[] }).blockers ?? []).some((b) => p.doc.querySelector(b) !== null)).toBe(false);
  });

  it('03-after-otp.html: every Tier I scheme reads and passes the checks (units x NAV, the Total row, the summary)', () => {
    const p = load('03-after-otp.html');
    const read = readDashboard(p.doc);
    expect(read).not.toBeNull();
    const h = read ?? [];
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((x) => /^t1-[a-z]+-[ecga]$/.test(x.ref) && x.kind === 'nps_scheme' && Number.isSafeInteger(x.valuePaise) && x.valuePaise > 0)).toBe(true);
    expect(h.every((x) => Number.isFinite(x.units) && Number.isSafeInteger(x.priceMicros))).toBe(true);
    expect(kfintechAdapter.next(READ, p, kfintechAdapter.classify(p))).toEqual({ type: 'ready' });
  });

  it('03-after-otp.html and 04-statement.html: Logout is the profile menu button, then the open menu\'s Logout', () => {
    for (const file of ['03-after-otp.html', '04-statement.html']) {
      const p = load(file);
      expect(kfintechAdapter.logout!(p, kfintechAdapter.classify(p))).toEqual({ type: 'click', selector: SEL.profileButton, label: 'Profile menu' });
      expect(p.doc.querySelectorAll(SEL.logout).length).toBe(0);
      p.doc.querySelector('[id="dropdownMenu"]')?.classList.add('show');
      expect(p.doc.querySelectorAll(SEL.logout).length).toBe(1);
      expect(kfintechAdapter.logout!(p, kfintechAdapter.classify(p))).toEqual({ type: 'click', selector: SEL.logout, label: 'Logout' });
    }
  });

  it('04-statement.html: the reader taps the menu\'s Dashboard, found once', () => {
    const p = load('04-statement.html');
    expect(kfintechAdapter.next(READ, p, kfintechAdapter.classify(p))).toEqual({ type: 'click', selector: SEL.dashboardLink, label: 'Dashboard' });
    expect(p.doc.querySelectorAll(SEL.dashboardLink).length).toBe(1);
  });
});
