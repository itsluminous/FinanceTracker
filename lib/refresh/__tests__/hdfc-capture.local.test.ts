/**
 * HDFC's real scrubbed pages, checked on kupraki's machine only. They stay outside git and this file
 * reads them from HDFC_CAPTURE_DIR, laid out as real/<file>.html plus real.json, for example:
 *
 *   HDFC_CAPTURE_DIR=~/repo/pf-fixtures-capture/hdfc npx vitest run lib/refresh/__tests__/hdfc-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text.
 * The committed tests ran these checks on the real sign-in page (dom-rendered.test.ts); they now run
 * there on lib/refresh/__fixtures__/hdfc/synthetic/login.html and here on the real one.
 */
import * as fs from 'fs';
import * as path from 'path';
import { hdfcAdapter } from '../adapters/hdfc';
import { isHiddenShell, isRendered } from '../dom';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';

/** Every page the capture holds, by file name. */
const FILES = [
  'accounts-desktop-fd-menu.html', 'accounts-desktop.html', 'accounts-mobile-menu.html', 'accounts-mobile.html',
  'accounts-single-derived.html', 'after-get-otp-entry.html', 'after-get-otp-loading.html', 'after-login-channel.html',
  'after-login-otp.html', 'dashboard-desktop.html', 'dashboard-mobile.html', 'fds-desktop.html', 'fds-mobile.html',
  'fds-none-desktop.html', 'fds-none-loading-desktop.html', 'fds-none-mobile.html', 'fds-paged-desktop-p1.html',
  'fds-paged-desktop-p2.html', 'logged-out.html', 'login.html', 'logout-confirm-mobile.html',
  'two-step-popup-derived.html', 'two-step-popup-later-derived.html',
].map((f) => path.join('real', f));

const SESSION_ALERT = '#multi-tab-active-session-alert-modal';

describeLocalCapture('HDFC_CAPTURE_DIR', 'HDFC real pages (local capture)', (dir) => {
  const doc = (f: string) => new DOMParser().parseFromString(fs.readFileSync(path.join(dir, f), 'utf8'), 'text/html');
  const blockersOn = (d: Document) => hdfcAdapter.blockers.flatMap((b) => Array.from(d.querySelectorAll(b)));

  it('holds every page this test knows, and real.json', () => {
    expect(htmlFiles(dir)).toEqual([...FILES].sort());
    expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(true);
  });

  it('real/login.html: the session-alert wrapper matches a blocker selector, but nothing a blocker matches is rendered', () => {
    const matched = blockersOn(doc('real/login.html'));
    expect(matched.some((m) => m.id === SESSION_ALERT.slice(1))).toBe(true);
    expect(matched.filter(isRendered).length).toBe(0);
  });

  it('real/login.html: once the wrapper shows its "Another Login Detected" content, it blocks', () => {
    const d = doc('real/login.html');
    d.querySelectorAll(`${SESSION_ALERT} > [hidden]`).forEach((n) => n.removeAttribute('hidden'));
    expect(blockersOn(d).filter(isRendered).some((m) => m.id === SESSION_ALERT.slice(1))).toBe(true);
  });

  it('real/login.html: isHiddenShell excludes the wrapper whose children are all hidden', () => {
    expect(isHiddenShell(doc('real/login.html').querySelector(SESSION_ALERT) as Element)).toBe(true);
  });
});
