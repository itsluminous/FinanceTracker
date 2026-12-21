/**
 * EPFO Member Passbook (passbook.epfindia.gov.in).
 *
 * Everything EPFO-specific lives in this file: when EPFO changes a page, the fix belongs here and
 * in __fixtures__/epfo. kupraki picked EPFO on 2026-12-14. The pages were captured in a session he
 * logged in to himself. The captures stay outside the repo and are checked there by
 * __tests__/epfo-capture.local.test.ts; __fixtures__/epfo/synthetic holds hand-written pages in
 * their shape:
 *
 *   /MemberPassBook/login (UAN, password, CAPTCHA, Sign In) --> the "Verify OTP" modal on the same
 *   page (six one-digit boxes) --> /MemberPassBook/home?token=... --> Logout.
 *
 * The member portal (unifiedportal-mem.epfindia.gov.in) is not used: its passbook page said "The
 * service is temporarily unavailable" in the capture, and a reload of any of its pages ended the
 * session. The Passbook site's home shows every balance the reader needs in one place.
 *
 * Rules kept here, not in the engine:
 * - Every login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types
 *   the saved UAN and password into the visible fields once (EPFO's script encrypts the password
 *   from that field when Sign In is tapped). The person types the CAPTCHA, taps Sign In and types
 *   the OTP in its six boxes; the app taps nothing until EPFO shows a logged-in page. In auto the
 *   app types the UAN and password, asks the CAPTCHA in the app (its picture copied from the page),
 *   taps Sign In, asks the OTP in the app, types it one digit per box and taps Verify. No
 *   refused-password or wrong-CAPTCHA page has been seen: the sign-in form shown again after Sign In
 *   is taken as a refusal, and any page the reader does not know stops the login (layout_changed),
 *   so nothing is tapped twice.
 * - What is read: the home page's "Member Wise Balance" card. One holding per member ID (one per
 *   employer), worth the balance EPFO shows for it, and those balances must add up to the card's
 *   "Total Balance" (#bal-total2). Any doubt (a row that does not read, a sum that does not match,
 *   a total of 0, which is what a page that has not finished loading would show) refuses the whole
 *   read, so part of a list is never saved as all of it. The balance is the employee and employer
 *   shares: EPFO's home leaves the pension (EPS) share out, and so does the reader.
 * - Every link on a logged-in page carries a one-time token. The reader never loads a URL itself:
 *   from any other logged-in page it clicks the header's Home link once. recoverUrl is null.
 * - EPFO serves the same HTML to a phone and a desktop (byte-identical in the capture), so there is
 *   one layout.
 * - Any dialog on a logged-in page stops the read; nothing on it is clicked. None was seen there.
 * - A missing element yields NaN or '' so the engine fails the step as layout_changed; nothing is
 *   guessed. Selectors are data: the engine passes them to the host as arguments.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable, isHiddenShell } from '../dom';
import { epfHoldings } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, ReadTarget, View } from '../types';

/** EPFO's origin, login page and limits are the registry's (lib/providers/registry.ts). */
const ENTRY = providerById('epfo') as ProviderEntry;
const ORIGINS: readonly string[] = ENTRY.origins;
const LOGIN_URL = ENTRY.loginUrl as string;

/** The passbook site's paths. Logged-in pages are its nav pages (data-name on the header links). */
const PRE_LOGIN_PATHS = [/^\/MemberPassBook\/?$/, /^\/MemberPassBook\/login\/?$/i, /^\/MemberPassBook\/Login\.jsp$/i];
const POST_LOGIN_PATHS = [/^\/MemberPassBook\/(home|passbook|service-history|profile)\/?$/];

/** Selectors, all from the real pages (2026-12-14). One place to change when EPFO changes its markup. */
const SEL = {
  // Login page: the form has no action; Sign In is a type=button with a click handler.
  loginBox: '[id="login-main-box"]',
  username: 'input[id="username"]',
  password: 'input[id="password"]',
  captchaInput: 'input[id="captcha"]',
  captchaImage: 'img[id="captcha_id"]',
  loginSubmit: 'button[id="login"]',
  // The OTP modal over the login page: "modal show" with aria-modal while it is up, aria-hidden before.
  otpModal: '[id="loginotpmodal"]',
  otpForm: 'form[id="loginotpform"]',
  // The OTP's six one-digit boxes (the 2nd to 6th enabled by EPFO's script as each is typed) and Verify.
  otpBoxes: 'form[id="loginotpform"] div.otp-field > input',
  otpVerify: 'form[id="loginotpform"] button[name="login-otp-verification"]',
  // Logged-in pages: the header's Logout link and its Home nav link. Both are href="#": EPFO's script
  // loads /MemberPassBook/logout, or /MemberPassBook/<data-name>?token=<the page's token>.
  logout: 'a[id="logout"]',
  homeLink: '[id="main_nav"] a.page-url[data-name="home"]',
  // Home: the "Member Wise Balance" card.
  memberRow: 'div[name="mid-list"]',
  memberId: 'span[name="mid-mid"]',
  memberBalance: 'span[name="mid-bal"] > span',
  total: '[id="bal-total2"]',
  // The passbook view page.
  passbookTable: '[id="table-pb"]',
  // Role and aria first; Bootstrap marks a showing modal "modal show".
  dialog: '.modal.show, [role="dialog"]:not(dialog), [role="alertdialog"]:not(dialog), [aria-modal="true"]:not(dialog), dialog[open]',
} as const;

const NOT_HIDDEN = [
  ':not([hidden])',
  ':not([inert])',
  ':not([aria-hidden="true"])',
  ':not([style*="display: none"])',
  ':not([style*="display:none"])',
].join('');

/**
 * Sent with every action: the host refuses to click while a dialog is rendered. The reader clicks
 * only on logged-in pages (Home, Logout), where EPFO showed no dialog in the capture, so any dialog
 * there (a forced password change, a notice) stops the click.
 */
const DIALOGS = ['.modal.show', '[role="dialog"]:not(dialog)', '[role="alertdialog"]:not(dialog)', '[aria-modal="true"]:not(dialog)', 'dialog[open]'];
const BLOCKERS: readonly string[] = DIALOGS.map((d) => `${d}${NOT_HIDDEN}`);
/** The same, with the OTP modal let through: only for typing the OTP into it and tapping its Verify. */
const OTP_BLOCKERS: readonly string[] = DIALOGS.map((d) => `${d}:not([id="loginotpmodal"]):not([id="loginotpmodal"] *)${NOT_HIDDEN}`);

/** A forced password change or an automation warning (never seen; worded from EPFO's other pages). */
const SECURITY_TEXT = /(reset|change|update) your password|password (has )?expired|unusual activity|suspicious/i;
/** EPFO member IDs: state and office (5 letters), establishment and extension (10 digits), serial (7). */
const MEMBER_ID = /^[A-Z]{5}[0-9]{17}$/;
/** An amount as EPFO's home shows it: Indian grouping ("12,34,567"), no sign, rarely paise. */
const AMOUNT = /^[0-9]{1,3}(?:,[0-9]{2})*(?:,[0-9]{3})?(?:\.[0-9]{1,2})?$|^[0-9]+(?:\.[0-9]{1,2})?$/;

function text(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function shown(doc: Document, selector: string): Element | null {
  const el = doc.querySelector(selector);
  return el && isActionable(el) ? el : null;
}

/** "12,34,567" to 1234567. Anything else (a sign, words, a misplaced comma, empty) is NaN. */
export function parseAmount(raw: string): number {
  const s = raw.trim().replace(/^(?:\u20b9|rs\.?|inr)\s*/i, '');
  if (!AMOUNT.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

/** Visible dialogs, outermost only; one whose whole content its markup hides is not one. */
function visibleDialogs(doc: Document): Element[] {
  const all = Array.from(doc.querySelectorAll(SEL.dialog)).filter((d) => isActionable(d) && !isHiddenShell(d));
  return all.filter((d) => !all.some((o) => o !== d && o.contains(d)));
}

function isLoggedIn(doc: Document): boolean {
  return doc.querySelector(SEL.logout) !== null;
}

/**
 * A forced password change or a warning: a dialog that says so, or a password field on a logged-in
 * page (EPFO's logged-in pages hold none). A menu link named "Change Password" is not one.
 */
function isSecurityPrompt(doc: Document): boolean {
  if (visibleDialogs(doc).some((d) => SECURITY_TEXT.test(text(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(isActionable);
}

function otpShowing(doc: Document): boolean {
  const modal = doc.querySelector(SEL.otpModal);
  return !!modal && modal.classList.contains('show') && isActionable(modal) && modal.querySelector(SEL.otpForm) !== null;
}

function classifyView(doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  if (!isLoggedIn(doc) && doc.querySelector(SEL.loginBox) && doc.querySelector(SEL.username)) return otpShowing(doc) ? 'otp' : 'login';
  if (!isLoggedIn(doc)) return 'unknown';
  if (doc.querySelector(SEL.memberRow) || doc.querySelector(SEL.total)) return 'accounts';
  return 'home';
}

/** The home page's member rows and total, or null when anything does not read. */
export function readMemberBalances(doc: Document): { digits: string; rupees: number }[] | null {
  const rows = Array.from(doc.querySelectorAll(SEL.memberRow));
  const totals = doc.querySelectorAll(SEL.total);
  if (rows.length === 0 || totals.length !== 1) return null;
  const total = parseAmount(text(totals[0]));
  if (!Number.isFinite(total) || total <= 0) return null;
  const out: { digits: string; rupees: number }[] = [];
  for (const row of rows) {
    const ids = row.querySelectorAll(SEL.memberId);
    const balances = row.querySelectorAll(SEL.memberBalance);
    if (ids.length !== 1 || balances.length !== 1) return null;
    const mid = text(ids[0]);
    const rupees = parseAmount(text(balances[0]));
    if (!MEMBER_ID.test(mid) || !Number.isFinite(rupees)) return null;
    out.push({ digits: mid.replace(/\D/g, ''), rupees });
  }
  // Each member ID once, and the rows add up to EPFO's own total (to the paisa).
  if (new Set(out.map((r) => r.digits)).size !== out.length) return null;
  const sum = out.reduce((a, r) => a + Math.round(r.rupees * 100), 0);
  return sum === Math.round(total * 100) ? out : null;
}

/** A holding the engine refuses (NaN amount): the read fails instead of saving part of a list. */
const UNREADABLE: HoldingRead = { ...epfHoldings([{ digits: '0000', rupees: 0 }])[0], ref: 'mid-unreadable', valuePaise: NaN };

export const epfoAdapter: ProviderAdapter = {
  provider: ENTRY.id,
  pathWords: ['MemberPassBook', 'login', 'home', 'passbook', 'service-history', 'logout'],
  actionLabels: ['EPFO balances', 'Home', 'Logout'],
  displayName: ENTRY.displayName,
  targets: ['holdings'],
  origins: ORIGINS,
  loginUrl: LOGIN_URL,
  maintenancePages: ENTRY.maintenancePages,
  layouts: ['desktop'],
  views: ['login', 'otp', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: ENTRY.maxLoginMode,
  handsOverAfterFill: true,
  maxCaptchaAttempts: ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: ENTRY.loginAttemptLimit,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    return { view: classifyView(page.doc), layout: 'desktop' };
  },

  urlState(url: string): UrlState {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return 'unknown';
    }
    if (u.protocol !== 'https:' || !ORIGINS.includes(u.origin)) return 'unknown';
    if (POST_LOGIN_PATHS.some((p) => p.test(u.pathname))) return 'post_login';
    if (PRE_LOGIN_PATHS.some((p) => p.test(u.pathname))) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    const doc = page.doc;
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return { type: 'blocked', reason: 'unknown_page' };
      case 'otp':
        return { type: 'needs_user', kind: 'otp' };
      // During a read this is EPFO's login page again (an ended session lands on /login?error=):
      // the engine fails the step as session_lost.
      case 'login':
        return { type: 'needs_user', kind: 'login' };
    }
    if (goal.kind === 'login') return { type: 'ready' };
    // Any dialog on a logged-in page stops the read before anything is read or clicked under it.
    if (visibleDialogs(doc).length > 0) return { type: 'blocked', reason: 'unknown_page' };
    if (c.view === 'accounts') {
      // EPFO fills the card by script right after the page loads; wait for the total once it is empty.
      const total = doc.querySelector(SEL.total);
      if (total && text(total) === '') {
        return { type: 'waitFor', condition: { kind: 'selector', selector: `${SEL.total}:not(:empty)` }, timeoutMs: 15_000, label: 'EPFO balances' };
      }
      return { type: 'ready' };
    }
    // Another logged-in page: the header's Home nav link, whose script uses the page's own token.
    const links = doc.querySelectorAll(SEL.homeLink);
    return links.length === 1 && isActionable(links[0]) ? { type: 'click', selector: SEL.homeLink, label: 'Home' } : { type: 'blocked', reason: 'unknown_page' };
  },

  // The header's Logout on any logged-in page, unless a dialog is up. EPFO asks no confirmation.
  logout(page: ParsedPage, c: Classification): Action | null {
    if (c.view !== 'accounts' && c.view !== 'home') return null;
    if (visibleDialogs(page.doc).length > 0) return null;
    return page.doc.querySelectorAll(SEL.logout).length === 1 && shown(page.doc, SEL.logout) ? { type: 'click', selector: SEL.logout, label: 'Logout' } : null;
  },

  // Every logged-in URL carries a one-time token: never load a guessed one.
  recoverUrl(): string | null {
    return null;
  },

  // In autofill the engine types the UAN and password here once; the CAPTCHA is the person's.
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login') return null;
    const doc = page.doc;
    if (!doc.querySelector(SEL.username) || !doc.querySelector(SEL.password) || !doc.querySelector(SEL.loginSubmit)) return null;
    const form: LoginForm = { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit };
    // The CAPTCHA field takes up to 6 characters; how many the picture shows is not stated, so no length.
    if (doc.querySelector(SEL.captchaInput) && doc.querySelector(SEL.captchaImage)) form.captcha = { input: SEL.captchaInput, image: SEL.captchaImage };
    return form;
  },

  // Six one-digit boxes, typed one digit each in auto, then Verify. Anything else is no form.
  otpForm(page: ParsedPage, c: Classification): CodeForm | null {
    if (c.view !== 'otp') return null;
    const doc = page.doc;
    const boxes = Array.from(doc.querySelectorAll(SEL.otpBoxes));
    if (boxes.length !== 6 || !boxes.every((b) => b.parentElement === boxes[0].parentElement && b.getAttribute('type') === 'number' && b.getAttribute('maxlength') === '1')) return null;
    if (doc.querySelectorAll(SEL.otpVerify).length !== 1) return null;
    const each = boxes.map((_, i) => `${SEL.otpBoxes}:nth-of-type(${i + 1})`);
    return { input: each[0], boxes: each, submit: SEL.otpVerify, blockers: OTP_BLOCKERS };
  },

  // The CAPTCHA is in the login form, not on a page of its own.
  captchaForm(): CaptchaForm | null {
    return null;
  },

  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    if (visibleDialogs(page.doc).length > 0) return [UNREADABLE];
    const rows = readMemberBalances(page.doc);
    return rows ? epfHoldings(rows) : [UNREADABLE];
  },
};

export { SEL as EPFO_SEL };
