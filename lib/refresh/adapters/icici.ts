/**
 * ICICI Bank, through its retail net banking (retailnetbanking.icici.bank.in).
 *
 * Everything ICICI-specific lives in this file and in __fixtures__/icici: when ICICI changes a page,
 * the fix belongs here. The saved pages there are hand-written (__fixtures__/icici/make-synthetic.py)
 * in the shape ICICI served on 2026-12-15; ICICI's own pages are not in git and are checked only by
 * __tests__/icici-capture.local.test.ts, on kupraki's machine:
 *
 *   / --> /login-page (User ID, Password, Login; an invisible reCAPTCHA, no OTP was asked) -->
 *   /overview (balances hidden until the eye is tapped) --> the phone menu > Deposits >
 *   Fixed Deposits --> /deposit (the FIXED DEPOSIT tab).
 *
 * ICICI is one Angular app: every page change is a route change, and the data arrive by encrypted
 * XHR, so only the page is read. The app loads pages from retailnetbanking.icici.bank.in, and from
 * the four ICICI origins its logout passes through (registry origins).
 *
 * Rules kept here, not in the engine:
 * - Any login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types the
 *   saved user ID and password into the User ID tab's fields once; the person taps Login, passes
 *   ICICI's reCAPTCHA if it asks for a picture puzzle, and types any OTP. The app taps nothing
 *   until the URL says logged in.
 * - Fully automatic: the app types both fields and taps Login. What ICICI does then was seen live on
 *   2026-12-27 (structure only, kupraki signing in, three times): it disables both fields and shows
 *   a loader and an empty modal for 2 to 4 seconds (busy: in auto, the engine's bounded waits after
 *   a submit), then routes to the overview. No OTP was asked and no puzzle drawn. Its invisible
 *   reCAPTCHA may draw Google's picture
 *   puzzle instead (puzzleShows, Google's own challenge frame, the same on every site): the engine
 *   leaves it to the person on the page and carries on once ICICI moves past it. Any other page
 *   after Login, an OTP page among them (none has been seen), is unknown and stops the login; the
 *   failed-login block then holds it. A refused password leaves the form filled, never submitted
 *   again.
 * - What is read: the overview's accounts card (balances) and the Fixed Deposits list (deposits).
 *   Neither page says who holds an account, so every row is the signed-in person's own: ICICI lists
 *   only the accounts of the customer who logged in (kupraki has no joint ICICI account).
 * - Any doubt refuses the whole target. Balances: the accounts card is not the active one, a row
 *   whose type, number, last 4 or amount does not read, or rows that do not add up to the card's
 *   total to the paisa. Deposits: the tab is not FIXED DEPOSIT, the row count is not the tab's count,
 *   the phone table does not list the same deposits and amounts as the wide one, a date or amount
 *   that does not read, rows that do not add up to Total Deposits, or two deposits with the same
 *   last 4 digits. So part of a list is never saved as all of it.
 * - The reader never taps the FLEXIBLE RD (IWISH) tab, PPF, SSY or any other item that opens ICICI's
 *   old Infinity site: that ends the session (seen in the capture).
 * - Any dialog on a logged-in page stops the read. Nothing on it is clicked.
 * - recoverUrl is null: the reader never loads a URL of its own on a logged-in page.
 * - Logout takes up to three clicks, for a phone-width WebView: the menu, its Log out, then the
 *   feedback page's Skip, which ends the logout.
 * - ICICI sends the same HTML to a phone and a desktop, so there is one layout.
 * - A missing element yields NaN or '' so the engine fails the step as layout_changed. Nothing is
 *   guessed. Selectors are data: the engine passes them to the host as arguments.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable, isHiddenShell } from '../dom';
import { accountHolding, depositHoldings, type DepositRow } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, ReadTarget, View } from '../types';

/** What the adapter takes from the registry entry. */
export type IciciSite = Pick<ProviderEntry, 'id' | 'displayName' | 'origins' | 'loginUrl' | 'maintenancePages' | 'maxLoginMode' | 'maxCaptchaAttempts' | 'loginAttemptLimit'>;

const PRE_LOGIN_PATHS = [/^\/$/, /^\/login-page\/?$/];
const POST_LOGIN_PATHS = [/^\/overview\/?$/, /^\/bank-account\/?$/, /^\/deposit\/?$/];

/** The section of the phone menu that holds Deposits, found by its own icon. */
const DEPOSITS_BOX = '#sidenav div.sidenav-icon-box:has(> img.sidenav-icon-box-img[src*="/new-icons/named/deposits"])';

/** Selectors, all from the pages ICICI served on 2026-12-15. One place to change when ICICI changes its markup. */
const SEL = {
  // Login page.
  username: 'input#user-id[name="username-l"]',
  password: 'input#password[name="password-l"]',
  // Disabled until ICICI's form says the fields are valid (kupraki's capture, 2026-12-15).
  loginSubmit: 'button.login-btn[type="submit"]',
  // After Login ICICI disables both fields (disabled="true") while it checks them (seen 2026-12-27).
  busyUsername: 'input#user-id[name="username-l"][disabled]',
  busyPassword: 'input#password[name="password-l"][disabled]',
  // Every logged-in page has the side menu, which a phone opens with the hamburger.
  sidenav: 'app-side-nav #sidenav',
  menu: '#menu-logo-tablet > img.menu-logo-svg',
  menuOpen: '#sidenav.active-sidenav',
  menuDeposits: `${DEPOSITS_BOX} > div.sidenav-text > a.font-10`,
  menuFixedDeposits: `${DEPOSITS_BOX} li.Deposits.Fixed.sub-menu-list-item > a.sub-menu-list-item-link`,
  menuLogout: '#sidenav div.profileContainer > div.profile:has(> p.textRed)',
  // The feedback page the logout passes through, on infinity.icici.bank.in.
  feedbackSkip: 'a#SKIP',
  feedbackContinue: 'a#CONTINUE',
  // The overview.
  overview: 'app-overview-module',
  eye: 'app-overview-module div.moneyArea > div.eyeArea',
  accountsCard: 'app-overview-module div.accountArea > div#one.accountDetails',
  accountRow: 'app-overview-module div.accountAreaMain div.detailsSub',
  // The deposits page.
  deposit: 'app-deposit',
  bankAccount: 'app-bank-account',
  // Role and aria first. Bootstrap marks a showing modal "show". ICICI keeps a hidden idle-session
  // modal (div.modal[role=dialog], no "show") on every page, so a .modal counts only with "show".
  dialog: '[role="dialog"]:not(dialog):not(.modal), [role="alertdialog"]:not(dialog):not(.modal), [aria-modal="true"]:not(dialog):not(.modal), dialog[open], .modal.show, ngb-modal-window',
} as const;

const NOT_HIDDEN = [
  ':not([hidden])',
  ':not([inert])',
  ':not([aria-hidden="true"])',
  ':not([style*="display: none"])',
  ':not([style*="display:none"])',
].join('');

// The same list as SEL.dialog. A bootstrap .modal counts only once it is shown, so the hidden
// idle-session modal never blocks a click, on a snapshot or on the rendered page.
const DIALOGS = [
  '[role="dialog"]:not(dialog):not(.modal)',
  '[role="alertdialog"]:not(dialog):not(.modal)',
  '[aria-modal="true"]:not(dialog):not(.modal)',
  'dialog[open]',
  '.modal.show',
  'ngb-modal-window',
];

/**
 * Google reCAPTCHA's challenge (the picture puzzle): a frame from Google in a wrapper it appends to
 * the body once drawn and shows or hides by its inline style. ICICI loads reCAPTCHA Enterprise
 * (2026-12-15 capture); Google serves it from either host.
 */
const PUZZLE_FRAMES: readonly string[] = ['iframe[src^="https://www.google.com/recaptcha/"][src*="bframe"]', 'iframe[src^="https://www.recaptcha.net/recaptcha/"][src*="bframe"]'];

/**
 * Sent with every action: the host refuses to click while a dialog is rendered, or while Google's
 * picture puzzle is (its frame counts only while drawn, as any blocker).
 */
const BLOCKERS: readonly string[] = [...DIALOGS.map((d) => `${d}${NOT_HIDDEN}`), ...PUZZLE_FRAMES];

/** A forced password change, a lock, a device binding or an automation warning, as a dialog says it. */
const SECURITY_TEXT = /change (your )?password|password (has )?expired|unusual activity|suspicious|(account|user( id)?) (is |has been )?(locked|blocked|disabled)|register (this|your) device|bind (this|your) device/i;

/** An amount in Indian grouping ("2,10,500.25": a last group of 3, groups of 2 before it) or plain ("210500.25"). */
const AMOUNT = /^[0-9]{1,2}(?:,[0-9]{2})*,[0-9]{3}(?:\.[0-9]{1,2})?$|^[0-9]+(?:\.[0-9]{1,2})?$/;

function text(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * "₹ 2,10,500.25", "₹0,000.00", "INR 2,10,500.25", "2,10,500.25 Cr" to 210500.25. "-₹1,500.00",
 * "₹-1,500.00" or "1,500.00 Dr" to -1500. Two signs, or anything else, is NaN.
 */
export function parseIciciAmount(raw: string): number {
  let s = raw.replace(/\s+/g, '').trim();
  let sign = 1;
  let signs = 0;
  const flag = /(cr|dr)\.?$/i.exec(s);
  if (flag) {
    s = s.slice(0, -flag[0].length);
    if (flag[1].toLowerCase() === 'dr') {
      sign = -1;
      signs += 1;
    }
  }
  if (s.startsWith('-')) {
    sign = -1;
    signs += 1;
    s = s.slice(1);
  }
  const cur = /^(?:\u20b9|rs\.?|inr)/i.exec(s);
  if (cur) s = s.slice(cur[0].length);
  if (s.startsWith('-')) {
    sign = -1;
    signs += 1;
    s = s.slice(1);
  }
  if (signs > 1 || (flag && signs > 0 && flag[1].toLowerCase() === 'cr')) return NaN;
  if (!AMOUNT.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ''));
  if (!Number.isFinite(n)) return NaN;
  // "-0.00" is 0, not -0.
  return n === 0 ? 0 : sign * n;
}

/** The last 4 digits of an account number, masked ("XXXXXXXX1234", "xx1234") or in full. Else ''. */
export function lastFour(raw: string): string {
  const m = /^(?:[Xx*]+|[0-9]*)([0-9]{4})$/.exec(raw.replace(/\s+/g, ''));
  return m ? m[1] : '';
}

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

/**
 * "Mar 31, 2027" (as the Fixed Deposits list shows it, a two-digit day) to "2027-03-31". A one-digit
 * day ("Jan 5, 2029") is also accepted. A date that does not exist is refused. Anything else is ''.
 */
export function parseIciciDate(raw: string): string {
  const m = /^([A-Za-z]{3}) ([0-9]{1,2}), ([0-9]{4})$/.exec(raw.replace(/\s+/g, ' ').trim());
  const mon = m ? MONTHS[m[1].toLowerCase()] : undefined;
  if (!m || !mon) return '';
  const iso = `${m[3]}-${mon}-${m[2].padStart(2, '0')}`;
  const back = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(back.getTime()) && back.toISOString().slice(0, 10) === iso ? iso : '';
}

/** "...\n001234564321-Savings" (an overview row's title) to its kind and number. Else null. */
function accountOfTitle(raw: string): { kind: 'savings' | 'current'; digits: string } | null {
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const m = /^([0-9]{9,18})-(Savings|Current)$/.exec(lines[lines.length - 1] ?? '');
  if (!m) return null;
  return { kind: m[2] === 'Savings' ? 'savings' : 'current', digits: m[1] };
}

export interface BalanceRow {
  kind: 'savings' | 'current';
  last4: string;
  rupees: number;
}

/**
 * Every account on the overview's accounts card, or null on any doubt: the card not there once or
 * not the active one, its total hidden or unread, no row, a row that does not read, or rows that
 * do not add up to the card's total. The person's own: ICICI lists only their accounts.
 */
export function readBalances(doc: Document): BalanceRow[] | null {
  const cards = doc.querySelectorAll(SEL.accountsCard);
  if (cards.length !== 1 || !cards[0].classList.contains('backgroundActive')) return null;
  const totals = cards[0].querySelectorAll(':scope > div.amountArea > p.moneyValue:not(.accountType)');
  if (totals.length !== 1) return null;
  const total = parseIciciAmount(text(totals[0]));
  if (!Number.isFinite(total)) return null;
  const rows = Array.from(doc.querySelectorAll(SEL.accountRow));
  if (rows.length === 0) return null;
  const out: BalanceRow[] = [];
  for (const row of rows) {
    const acc = accountOfTitle(row.getAttribute('title') ?? '');
    const names = row.querySelectorAll('p.name');
    const amounts = row.querySelectorAll('p.amount');
    if (!acc || names.length !== 2 || amounts.length !== 1) return null;
    const shown = /^-([0-9]{4})$/.exec(text(names[1]));
    // The last 4 the row shows must be the last 4 of the number in its title.
    if (!shown || shown[1] !== acc.digits.slice(-4)) return null;
    const rupees = parseIciciAmount(text(amounts[0]));
    // A bank account may be overdrawn, so it may read below 0 (the save allows it for bank balances only).
    if (!Number.isFinite(rupees)) return null;
    out.push({ kind: acc.kind, last4: shown[1], rupees });
  }
  const sum = out.reduce((a, r) => a + Math.round(r.rupees * 100), 0);
  if (sum !== Math.round(total * 100)) return null;
  const keys = out.map((r) => `${r.kind}|${r.last4}`);
  return new Set(keys).size === keys.length ? out : null;
}

/**
 * Every fixed deposit on the deposits page, or null on any doubt: the FIXED DEPOSIT tab not the
 * active one, its count missing or not the number of rows, the phone table not listing the same
 * numbers and amounts, a row that does not read, rows that do not add up to Total Deposits, or two
 * deposits with the same last 4 digits.
 */
export function readDeposits(doc: Document): DepositRow[] | null {
  const pages = doc.querySelectorAll(SEL.deposit);
  if (pages.length !== 1) return null;
  const page = pages[0];
  const active = page.querySelectorAll('ul.tabbar > li.tabItem.active');
  if (active.length !== 1 || text(active[0].querySelector(':scope > span.tabText')) !== 'FIXED DEPOSIT') return null;
  const count = /^([0-9]{1,3})$/.exec(text(active[0].querySelector(':scope > span.count')));
  if (!count) return null;
  const totals = page.querySelectorAll('div.fd-balance div.col4total2 > p.sub-totalfdfont');
  if (totals.length !== 1) return null;
  const total = parseIciciAmount(text(totals[0]));
  if (!Number.isFinite(total)) return null;
  const tabs = page.querySelectorAll('div.all-deposits > div.deposit-tab');
  if (tabs.length !== 1) return null;
  const rows = Array.from(tabs[0].querySelectorAll(':scope > div.row-info1'));
  const phone = Array.from(page.querySelectorAll('div.deposit-mobile > table > tbody > tr'));
  if (rows.length !== Number(count[1]) || phone.length !== rows.length) return null;
  const out: DepositRow[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const under = row.nextElementSibling;
    if (!under || !under.matches('div.row-info2')) return null;
    const numbers = under.querySelectorAll(':scope > div.deskstyle');
    const dates = row.querySelectorAll(':scope > div.mat-date');
    const amounts = row.querySelectorAll(':scope > div.mat-amt.desktop-screen');
    if (numbers.length !== 1 || dates.length !== 1 || amounts.length !== 1) return null;
    const num = /^([0-9]{9,18}) \*/.exec(text(numbers[0]));
    const maturityDate = parseIciciDate(text(dates[0]));
    const rupees = parseIciciAmount(text(amounts[0]));
    if (!num || !maturityDate || !Number.isFinite(rupees) || rupees < 0) return null;
    // The phone table lists the same deposits in the same order: its number and amount must agree.
    const heads = phone[i].querySelectorAll(':scope > td span.sum-head');
    const phoneAmounts = phone[i].querySelectorAll(':scope > td.sum-amount');
    if (heads.length < 1 || phoneAmounts.length !== 1) return null;
    if (text(heads[heads.length - 1]) !== num[1] || parseIciciAmount(text(phoneAmounts[0])) !== rupees) return null;
    out.push({ amountRupees: rupees, maturityDate, last4: num[1].slice(-4) });
  }
  const sum = out.reduce((a, r) => a + Math.round(r.amountRupees * 100), 0);
  if (sum !== Math.round(total * 100)) return null;
  const keys = out.map((r) => r.last4);
  return new Set(keys).size === keys.length ? out : null;
}

/** A holding the engine refuses (NaN amount): the read fails instead of saving part of a list. */
function unreadable(target: ReadTarget): HoldingRead[] {
  if (target.kind === 'deposits') return depositHoldings([{ amountRupees: NaN, maturityDate: '', last4: '0000' }]);
  return [accountHolding('0000', null, NaN)];
}

/** Visible dialogs, outermost only; one whose whole content its markup hides is not one. */
function visibleDialogs(doc: Document): Element[] {
  const all = Array.from(doc.querySelectorAll(SEL.dialog)).filter((d) => isActionable(d) && !isHiddenShell(d));
  return all.filter((d) => !all.some((o) => o !== d && o.contains(d)));
}

function isFeedback(doc: Document): boolean {
  return doc.querySelector(SEL.feedbackSkip) !== null && doc.querySelector(SEL.feedbackContinue) !== null;
}

function isLoggedIn(doc: Document): boolean {
  return doc.querySelector(SEL.sidenav) !== null && doc.querySelector(SEL.username) === null;
}

function isSecurityPrompt(doc: Document): boolean {
  if (visibleDialogs(doc).some((d) => SECURITY_TEXT.test(text(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(isActionable);
}

function classifyView(doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  if (isFeedback(doc)) return 'home';
  if (!isLoggedIn(doc)) return doc.querySelector(SEL.username) && doc.querySelector(SEL.password) ? 'login' : 'unknown';
  if (doc.querySelector(SEL.deposit)) return 'fds';
  if (doc.querySelector(SEL.bankAccount)) return 'accounts';
  return doc.querySelector(SEL.overview) ? 'home' : 'unknown';
}

/**
 * Undrawn by its markup: the hidden attribute, or an inline display none, visibility hidden or
 * collapse, or opacity 0. Kept here rather than in dom.ts: dom.ts's rules also count aria-hidden and
 * inert, and every adapter uses them, so the puzzle's own rule does not change theirs.
 */
function undrawn(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true;
  const s = (el.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase();
  // The opacity rule is dom.ts isTargetActionable's: 0, 0.0, .0 or 0%, with or without !important.
  return /(^|;)display:none/.test(s) || /(^|;)visibility:(hidden|collapse)/.test(s) || /(^|;)opacity:(?=[\d.])0*\.?0*%?(;|$|!)/.test(s);
}

/**
 * Google's picture puzzle shows: one of its challenge frames with nothing on it or an ancestor that
 * its markup hides. Google keeps the wrapper in the page once drawn and hides it with visibility:
 * hidden and opacity 0. aria-hidden and inert are not read: they say what assistive tech and focus
 * see, not what is drawn, and a modal library sets aria-hidden on the body's other children while
 * its modal is open (ICICI shows a modal while it checks the login).
 */
export function puzzleShows(doc: Document): boolean {
  return PUZZLE_FRAMES.some((sel) =>
    Array.from(doc.querySelectorAll(sel)).some((f) => {
      for (let n: Element | null = f; n; n = n.parentElement) if (undrawn(n)) return false;
      return true;
    }),
  );
}

/** ICICI checking the login it was given: both fields disabled. */
function isBusy(doc: Document): boolean {
  return doc.querySelectorAll(SEL.busyUsername).length === 1 && doc.querySelectorAll(SEL.busyPassword).length === 1;
}

function one(doc: Document, selector: string): Element | null {
  const all = doc.querySelectorAll(selector);
  return all.length === 1 && isActionable(all[0]) ? all[0] : null;
}

/** The ICICI adapter for one registry entry. */
export function makeIciciAdapter(site: IciciSite): ProviderAdapter {
  const origins = site.origins;
  const [main] = origins;
  return {
    provider: site.id,
    pathWords: ['login-page', 'overview', 'bank-account', 'deposit', 'corp', 'personal-banking', 'logout'],
    actionLabels: ['Show balances', 'ICICI accounts', 'Menu', 'Deposits', 'Fixed deposits', 'Log out', 'Skip'],
    displayName: site.displayName,
    targets: ['balances', 'deposits'],
    origins,
    loginUrl: site.loginUrl ?? '',
    maintenancePages: site.maintenancePages,
    layouts: ['desktop'],
    views: ['login', 'home', 'accounts', 'fds', 'security_prompt', 'unknown'],
    maxLoginMode: site.maxLoginMode,
    handsOverAfterFill: true,
    maxCaptchaAttempts: site.maxCaptchaAttempts,
    loginAttemptLimit: site.loginAttemptLimit,
    maxLogoutClicks: 3,
    blockers: BLOCKERS,

    classify(page: ParsedPage): Classification {
      return { view: classifyView(page.doc), layout: 'desktop' };
    },

    /**
     * Logged in on the net banking pages only. The logout's feedback page (on infinity.icici.bank.in,
     * with a FED_ID) also counts, so the logout can tap its Skip. Every other page of the other
     * origins (the logout's redirects, the logged-out page, Infinity) is unknown.
     */
    urlState(url: string): UrlState {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return 'unknown';
      }
      if (u.protocol !== 'https:' || !origins.includes(u.origin)) return 'unknown';
      if (u.origin === main) {
        if (POST_LOGIN_PATHS.some((p) => p.test(u.pathname))) return 'post_login';
        if (PRE_LOGIN_PATHS.some((p) => p.test(u.pathname))) return 'pre_login';
        return 'unknown';
      }
      if (u.origin === 'https://infinity.icici.bank.in' && /^\/corp\/[^/]+$/.test(u.pathname) && u.searchParams.has('FED_ID')) return 'post_login';
      return 'unknown';
    },

    next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
      const doc = page.doc;
      switch (c.view) {
        case 'security_prompt':
          return { type: 'blocked', reason: 'security_prompt' };
        case 'unknown':
          return { type: 'blocked', reason: 'unknown_page' };
        // During a read this is ICICI's login page again: the engine fails the step as session_lost.
        case 'login':
          // Auto only: the puzzle is the person's (the engine hands the page over). While ICICI checks
          // a login (both fields disabled, seen only after Login) the page is not one to act on: the
          // engine's bounded waits for a page after a submit apply, a check that never ends stops the
          // login, and one before anything was sent stops it with nothing typed (layout_changed). In user_types and autofill the person signs in and the engine waits on the URL, as
          // before; during a read the login page is session_lost, as before.
          if (goal.kind === 'login' && goal.mode === 'auto' && !puzzleShows(doc) && isBusy(doc)) return { type: 'blocked', reason: 'unknown_page' };
          return { type: 'needs_user', kind: 'login' };
      }
      // The logout's feedback page: the session is over.
      if (isFeedback(doc)) return { type: 'blocked', reason: 'session_lost' };
      if (goal.kind === 'login') return { type: 'ready' };
      if (visibleDialogs(doc).length > 0) return { type: 'blocked', reason: 'unknown_page' };
      const read = goal.target.kind;
      if (read === 'balances') {
        // Read on the overview only. Its balances stay hidden until the eye is tapped.
        if (c.view !== 'home') return { type: 'blocked', reason: 'unknown_page' };
        const cards = doc.querySelectorAll(SEL.accountsCard);
        if (cards.length !== 1) {
          return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.accountsCard }, timeoutMs: 15_000, label: 'ICICI accounts' };
        }
        if (text(cards[0]).includes('\u2022')) return one(doc, SEL.eye) ? { type: 'click', selector: SEL.eye, label: 'Show balances' } : { type: 'blocked', reason: 'unknown_page' };
        if (!doc.querySelector(SEL.accountRow)) return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.accountRow }, timeoutMs: 15_000, label: 'ICICI accounts' };
        return { type: 'ready' };
      }
      if (read !== 'deposits') return { type: 'blocked', reason: 'unknown_page' };
      if (c.view === 'fds') {
        // The reader never taps a tab here: FLEXIBLE RD (IWISH) ends the session. Another tab showing
        // than FIXED DEPOSIT stops the read.
        const tab = doc.querySelectorAll(`${SEL.deposit} ul.tabbar > li.tabItem.active > span.tabText`);
        if (tab.length !== 1 || text(tab[0]) !== 'FIXED DEPOSIT') return { type: 'blocked', reason: 'unknown_page' };
        if (!doc.querySelector(`${SEL.deposit} div.all-deposits`)) {
          return { type: 'waitFor', condition: { kind: 'selector', selector: `${SEL.deposit} div.all-deposits` }, timeoutMs: 15_000, label: 'ICICI accounts' };
        }
        return { type: 'ready' };
      }
      // To the Fixed Deposits list through the phone menu: the menu, its Deposits, then Fixed Deposits.
      if (!doc.querySelector(SEL.menuOpen)) return one(doc, SEL.menu) ? { type: 'click', selector: SEL.menu, label: 'Menu' } : { type: 'blocked', reason: 'unknown_page' };
      if (one(doc, SEL.menuFixedDeposits)) return { type: 'click', selector: SEL.menuFixedDeposits, label: 'Fixed deposits' };
      return one(doc, SEL.menuDeposits) ? { type: 'click', selector: SEL.menuDeposits, label: 'Deposits' } : { type: 'blocked', reason: 'unknown_page' };
    },

    /**
     * Logout, one click per call: the feedback page's Skip, the open menu's Log out, or the phone
     * menu. Nothing under a dialog is clicked.
     */
    logout(page: ParsedPage, c: Classification): Action | null {
      if (c.view !== 'home' && c.view !== 'accounts' && c.view !== 'fds') return null;
      const doc = page.doc;
      if (isFeedback(doc)) return one(doc, SEL.feedbackSkip) ? { type: 'click', selector: SEL.feedbackSkip, label: 'Skip' } : null;
      if (visibleDialogs(doc).length > 0) return null;
      if (doc.querySelector(SEL.menuOpen)) return one(doc, SEL.menuLogout) ? { type: 'click', selector: SEL.menuLogout, label: 'Log out' } : null;
      return one(doc, SEL.menu) ? { type: 'click', selector: SEL.menu, label: 'Menu' } : null;
    },

    recoverUrl(): string | null {
      return null;
    },

    puzzleShows(page: ParsedPage): boolean {
      return puzzleShows(page.doc);
    },

    // In autofill the engine types the user ID and password here once and Login is the person's tap.
    // In auto the engine types them and taps Login itself.
    loginForm(page: ParsedPage, c: Classification): LoginForm | null {
      if (c.view !== 'login') return null;
      const doc = page.doc;
      if (doc.querySelectorAll(SEL.username).length !== 1 || doc.querySelectorAll(SEL.password).length !== 1) return null;
      return { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit };
    },

    otpForm(): CodeForm | null {
      return null;
    },

    captchaForm(): CaptchaForm | null {
      return null;
    },

    extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
      if (target.kind !== 'balances' && target.kind !== 'deposits') return [];
      if (visibleDialogs(page.doc).length > 0) return unreadable(target);
      if (target.kind === 'balances') {
        const rows = readBalances(page.doc);
        return rows ? rows.map((r) => accountHolding(r.last4, r.kind, r.rupees)) : unreadable(target);
      }
      const deposits = readDeposits(page.doc);
      return deposits ? depositHoldings(deposits) : unreadable(target);
    },
  };
}

/** ICICI's origins, login page and limits are the registry's (lib/providers/registry.ts). */
export const iciciAdapter: ProviderAdapter = makeIciciAdapter(providerById('icici') as ProviderEntry);

export { SEL as ICICI_SEL };
