/**
 * State Bank of India, through YONO SBI on the web (yonoretail.sbi.bank.in).
 *
 * Everything SBI-specific lives in this file and in __fixtures__/sbi: when SBI changes a page, the
 * fix belongs here. The saved pages there are hand-written (__fixtures__/sbi/make-synthetic.py) in
 * the shape SBI served on 2026-12-15; SBI's own pages are not in git and are checked only by
 * __tests__/sbi-capture.local.test.ts, on kupraki's machine:
 *
 *   / --> /registration/welcome (Username, Password, CAPTCHA, Login) --> the OTP dialog on the same
 *   page (six one-digit boxes) --> /home/landingPage/homePage --> "View All Accounts" -->
 *   /home/landingPage/oneViewStatement/one-view-statements (Transaction Accounts, Deposits, Loans).
 *
 * YONO is one Angular app: every page change is a route change, and the balances arrive by XHR
 * from api.onlineyono.sbi.bank.in. The app loads pages only from yonoretail.sbi.bank.in.
 *
 * Rules kept here, not in the engine:
 * - Every login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types
 *   the saved username and password into the sign-in form once (SBI's script encrypts the password
 *   from that field when Login is tapped); the person types the CAPTCHA, taps Login and types the
 *   OTP in its six boxes, and the app taps nothing until the URL says logged in. In auto the app
 *   types the username and password, asks the CAPTCHA in the app (its picture copied from the
 *   page), taps Login, asks the OTP in the app, types it one digit per box and taps Proceed. A
 *   refused password shows "Incorrect username or password" and the tries left (bad_credentials);
 *   an error that names the CAPTCHA is read as a wrong CAPTCHA (never seen, worded from the other).
 * - What is read: the one-view page's Transaction Accounts (balances) and Deposits (deposits)
 *   sections. Each is an accordion section the reader opens by its header. Loans are not read.
 *   PPF is not on this page.
 * - Any doubt refuses the whole target: a section whose row count is not the count in its header,
 *   rows that do not add up to the header's total to the paisa, an account type the reader does not
 *   know, an ownership it cannot read, a deposit with no maturity date, or two rows of one kind with
 *   the same last 4 digits. So part of a list is never saved as all of it.
 * - Only accounts the person holds as primary are saved: SBI's "OWN" and "OWN & JOIN". A "JOIN"
 *   row (the person is the second holder) still counts toward the header total, but is left out,
 *   so a joint account is saved once, by its primary holder, never twice in one family.
 * - Any dialog on a logged-in page stops the read. Nothing on it is clicked.
 * - recoverUrl is null: the reader never loads a URL of its own on a logged-in page.
 * - Logout takes up to four clicks, for a phone-width WebView: the menu, its Logout, "Yes, go
 *   ahead", then the feedback popup's Skip, which is what ends the session.
 * - SBI sends the same HTML to a phone and a desktop, so there is one layout.
 * - A missing element yields NaN or '' so the engine fails the step as layout_changed. Nothing is
 *   guessed. Selectors are data: the engine passes them to the host as arguments.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable, isHiddenShell } from '../dom';
import { accountHolding, depositHoldings, type DepositRow } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, ReadTarget, View } from '../types';

/** What the adapter takes from the registry entry. */
export type SbiSite = Pick<ProviderEntry, 'id' | 'displayName' | 'origins' | 'loginUrl' | 'maintenancePages' | 'maxLoginMode' | 'maxCaptchaAttempts' | 'loginAttemptLimit'>;

const PRE_LOGIN_PATHS = [/^\/$/, /^\/registration\/welcome\/?$/];
const POST_LOGIN_PATHS = [/^\/home\/landingPage\/homePage\/?$/, /^\/home\/landingPage\/oneViewStatement\/one-view-statements\/?$/];

/** Selectors, all from the real pages (2026-12-15). One place to change when SBI changes its markup. */
const SEL = {
  // Login page and its OTP dialog. Angular numbers the input ids, so aria labels are used.
  username: 'input[aria-label="UserName"]',
  // The password and Login of the form that holds the username (the page's other form is the
  // mobile-number login). Login is the person's tap; its class changes once the form is valid.
  password: 'form:has(input[aria-label="UserName"]) input[type="password"]',
  loginSubmit: 'form:has(input[aria-label="UserName"]) button[class^="login-button"]',
  // The CAPTCHA field and its picture in the same form (2026-12-15). Its length is not stated.
  captchaInput: 'form:has(input[aria-label="UserName"]) input[aria-label="enterCaptchaLabel"]',
  captchaImage: 'form:has(input[aria-label="UserName"]) img[alt="captcha"]',
  // The error line under the form after a refused Login.
  loginError: 'form:has(input[aria-label="UserName"]) span.in-line-err-msg',
  // The OTP dialog's Proceed (disabled until every box holds a digit).
  otpProceed: 'dff-mpin-dialog [role="dialog"] button.mdc-button',
  otpDialog: 'dff-mpin-dialog [role="dialog"]',
  otpBox: 'input.input-value-otp',
  // Every logged-in page has the header's Logout (shown on a wide screen) and the phone menu.
  logout: 'app-latest-header button.logout',
  menu: 'app-latest-header div.hamburger-icon > img[alt="menu"]',
  menuOpen: '#offcanvasWithBackdrop.show',
  menuLogout: '#offcanvasWithBackdrop.show div.logoutMobile',
  logoutYes: 'app-logout-popup2 [role="dialog"] dff-button[aria-label="allow"] button',
  feedbackSkip: 'app-feedback-popup-end-state #rewardModal button.skip-button',
  // Landing page: the "View All Accounts" button.
  viewAll: 'div.oneViewButton button.proceed-btn-sections-small-remove',
  // The one-view page.
  oneView: 'app-one-view div.card',
  loading: 'div.spinner-border, div.loader',
  // Role and aria first. Bootstrap marks a showing modal or menu "show".
  dialog: '[role="dialog"]:not(dialog), [role="alertdialog"]:not(dialog), [aria-modal="true"]:not(dialog), dialog[open], .modal.show, .offcanvas.show',
} as const;

/** The one-view section each target reads, its header label and its cells. */
const SECTIONS = {
  balances: { section: 'div.section.section-border-txn', label: 'Transaction accounts', type: 'td.mat-column-productCategory', amount: 'td.mat-column-availableBalance' },
  deposits: { section: 'div.section.section-border-deposit', label: 'Deposits', type: 'td.mat-column-accountType', amount: 'td.mat-column-currentValue' },
} as const;
type ReadKind = keyof typeof SECTIONS;

const NOT_HIDDEN = [
  ':not([hidden])',
  ':not([inert])',
  ':not([aria-hidden="true"])',
  ':not([style*="display: none"])',
  ':not([style*="display:none"])',
].join('');

const DIALOGS = ['[role="dialog"]:not(dialog)', '[role="alertdialog"]:not(dialog)', '[aria-modal="true"]:not(dialog)', 'dialog[open]', '.modal.show', '.offcanvas.show'];

/** Sent with every action: the host refuses to click while a dialog or the open menu is rendered. */
const BLOCKERS: readonly string[] = DIALOGS.map((d) => `${d}${NOT_HIDDEN}`);

/** The blockers with one known container let through, for the one click inside it. */
function blockersExcept(container: string): string[] {
  return DIALOGS.map((d) => `${d}:not(${container}):not(${container} *)${NOT_HIDDEN}`);
}

/** A forced password change, a lock or an automation warning, as a dialog says it. */
const SECURITY_TEXT = /change (your )?password|password (has )?expired|unusual activity|suspicious|(account|user) (is )?(locked|blocked)|register (this|your) device/i;

/**
 * An amount as the one-view page shows it: "₹2,10,500.25", optional minus. Grouping must be Indian
 * (a last group of 3, groups of 2 before it) or absent, so "12,34" is refused, not read as 1234.
 */
const AMOUNT = /^[0-9]{1,2}(?:,[0-9]{2})*,[0-9]{3}(?:\.[0-9]{1,2})?$|^[0-9]+(?:\.[0-9]{1,2})?$/;

function text(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** "₹2,10,500.25" to 210500.25, "-₹1,500.00" or "₹-1,500.00" to -1500. Anything else is NaN. */
export function parseSbiAmount(raw: string): number {
  let s = raw.replace(/\s+/g, '').trim();
  let sign = 1;
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  }
  const cur = /^(?:\u20b9|rs\.?|inr)/i.exec(s);
  if (cur) s = s.slice(cur[0].length);
  if (s.startsWith('-')) {
    if (sign === -1) return NaN;
    sign = -1;
    s = s.slice(1);
  }
  if (!AMOUNT.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? sign * n : NaN;
}

/** The last 4 digits of an account number, masked ("XXXXXXX1234") or shown in full. Else ''. */
export function lastFour(raw: string): string {
  const m = /^(?:X+|[0-9]*)([0-9]{4})$/.exec(raw.replace(/\s+/g, ''));
  return m ? m[1] : '';
}

/** "31-03-2027" (DD-MM-YYYY, as the Deposits table shows it) to "2027-03-31". Anything else is ''. */
export function parseSbiDate(raw: string): string {
  const m = /^([0-9]{2})-([0-9]{2})-([0-9]{4})$/.exec(raw.trim());
  if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const back = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(back.getTime()) && back.toISOString().slice(0, 10) === iso ? iso : '';
}

/** SBI's ownership words to whether the person is the primary holder. Anything else is null. */
function primaryHolder(raw: string): boolean | null {
  const s = raw.replace(/\s+/g, ' ').trim().toUpperCase();
  if (s === 'OWN' || s === 'OWN & JOIN') return true;
  if (s === 'JOIN') return false;
  return null;
}

function balanceKind(raw: string): 'savings' | 'current' | null {
  const s = raw.trim().toLowerCase();
  if (/^savings( bank)?( account)?$/.test(s)) return 'savings';
  if (/^current( account)?$/.test(s)) return 'current';
  return null;
}

function isDeposit(raw: string): boolean {
  return /^(regular|tax saving|senior citizen|flexi|special)? ?(fd|fixed deposit|term deposit|stdr|tdr)$|^multi option deposit$|^mod$/i.test(raw.trim());
}

export interface SectionRow {
  kind: 'savings' | 'current' | 'fixed_deposit';
  last4: string;
  rupees: number;
  maturityDate: string;
  primary: boolean;
}

/**
 * Every row of one open one-view section, primary or not, or null on any doubt: the section not
 * there once or not open, a row count that is not the header's count, a row that does not read, or
 * rows that do not add up to the header's total.
 */
export function readSection(doc: Document, read: ReadKind): SectionRow[] | null {
  const cfg = SECTIONS[read];
  const sections = doc.querySelectorAll(`app-one-view ${cfg.section}`);
  if (sections.length !== 1) return null;
  const section = sections[0];
  const header = section.querySelector(':scope > div.header');
  if (!header || !header.classList.contains('header-open')) return null;
  const countText = text(header.querySelectorAll('div.header-text-section > span')[1]);
  const count = /^\(([0-9]{1,3})\)$/.exec(countText);
  const amounts = header.querySelectorAll('p.amount');
  if (!count || amounts.length !== 1) return null;
  const total = parseSbiAmount(text(amounts[0]));
  if (!Number.isFinite(total)) return null;
  const rows = Array.from(section.querySelectorAll(':scope > div.body tbody tr.table-row'));
  if (rows.length !== Number(count[1])) return null;
  const out: SectionRow[] = [];
  for (const row of rows) {
    const numbers = row.querySelectorAll('td.mat-column-accountNumber a');
    const types = row.querySelectorAll(cfg.type);
    const owners = row.querySelectorAll('td.mat-column-modeOfOperation div.cifRel');
    const amountCells = row.querySelectorAll(cfg.amount);
    if (numbers.length !== 1 || types.length !== 1 || owners.length !== 1 || amountCells.length !== 1) return null;
    const last4 = lastFour(text(numbers[0]));
    const primary = primaryHolder(text(owners[0]));
    const rupees = parseSbiAmount(text(amountCells[0]));
    if (!last4 || primary === null || !Number.isFinite(rupees)) return null;
    if (read === 'balances') {
      const kind = balanceKind(text(types[0]));
      if (!kind) return null;
      // A bank account may be overdrawn, so it may read below 0 (the save allows it for bank
      // balances only). A deposit below 0 is not a deposit, so it refuses the section.
      out.push({ kind, last4, rupees, maturityDate: '', primary });
    } else {
      if (!isDeposit(text(types[0])) || rupees < 0) return null;
      const maturityDate = parseSbiDate(text(row.querySelector('td.mat-column-maturityDate')));
      if (!maturityDate) return null;
      out.push({ kind: 'fixed_deposit', last4, rupees, maturityDate, primary });
    }
  }
  const sum = out.reduce((a, r) => a + Math.round(r.rupees * 100), 0);
  if (sum !== Math.round(total * 100)) return null;
  // Only the person's own rows are saved, so only they can collide in the saved data. A row the
  // page repeats is already refused above: the count and the total no longer match the header.
  const mine = out.filter((r) => r.primary);
  const keys = mine.map((r) => `${r.kind}|${r.last4}`);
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

function isLoggedIn(doc: Document): boolean {
  return doc.querySelector(SEL.logout) !== null;
}

function isSecurityPrompt(doc: Document): boolean {
  if (visibleDialogs(doc).some((d) => SECURITY_TEXT.test(text(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(isActionable);
}

function classifyView(doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  if (!isLoggedIn(doc)) {
    if (!doc.querySelector(SEL.username)) return 'unknown';
    const otp = doc.querySelector(SEL.otpDialog);
    return otp && isActionable(otp) && otp.querySelector(SEL.otpBox) ? 'otp' : 'login';
  }
  if (doc.querySelector(SEL.oneView)) return 'accounts';
  return 'home';
}

/** The sign-in form's error line: a refused password, or (by its words) a wrong CAPTCHA. */
function loginNotice(doc: Document): 'bad_credentials' | 'wrong_captcha' | undefined {
  const said = Array.from(doc.querySelectorAll(SEL.loginError))
    .filter((e) => isActionable(e))
    .map((e) => text(e))
    .join(' ');
  if (/incorrect (username|user name|user id) or password/i.test(said)) return 'bad_credentials';
  if (/captcha/i.test(said)) return 'wrong_captcha';
  return undefined;
}

function one(doc: Document, selector: string): Element | null {
  const all = doc.querySelectorAll(selector);
  return all.length === 1 && isActionable(all[0]) ? all[0] : null;
}

/** The SBI adapter for one registry entry. */
export function makeSbiAdapter(site: SbiSite): ProviderAdapter {
  const origins = site.origins;
  return {
    provider: site.id,
    pathWords: ['registration', 'welcome', 'home', 'landingPage', 'homePage', 'oneViewStatement', 'one-view-statements'],
    actionLabels: ['View all accounts', 'Transaction accounts', 'Deposits', 'SBI accounts', 'Menu', 'Logout', 'Yes, go ahead', 'Skip'],
    displayName: site.displayName,
    targets: ['balances', 'deposits'],
    origins,
    loginUrl: site.loginUrl ?? '',
    maintenancePages: site.maintenancePages,
    layouts: ['desktop'],
    views: ['login', 'otp', 'home', 'accounts', 'security_prompt', 'unknown'],
    maxLoginMode: site.maxLoginMode,
    handsOverAfterFill: true,
    maxCaptchaAttempts: site.maxCaptchaAttempts,
    loginAttemptLimit: site.loginAttemptLimit,
    maxLogoutClicks: 4,
    blockers: BLOCKERS,

    classify(page: ParsedPage): Classification {
      const view = classifyView(page.doc);
      const notice = view === 'login' ? loginNotice(page.doc) : undefined;
      return notice ? { view, layout: 'desktop', notice } : { view, layout: 'desktop' };
    },

    urlState(url: string): UrlState {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return 'unknown';
      }
      if (u.protocol !== 'https:' || !origins.includes(u.origin)) return 'unknown';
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
        // During a read this is SBI's login page again: the engine fails the step as session_lost.
        case 'login':
          return { type: 'needs_user', kind: 'login' };
      }
      if (goal.kind === 'login') return { type: 'ready' };
      if (visibleDialogs(doc).length > 0) return { type: 'blocked', reason: 'unknown_page' };
      if (doc.querySelector(SEL.loading)) {
        return { type: 'waitFor', condition: { kind: 'selector', selector: `body:not(:has(${SEL.loading}))` }, timeoutMs: 15_000, label: 'SBI accounts' };
      }
      if (c.view === 'home') {
        return one(doc, SEL.viewAll) ? { type: 'click', selector: SEL.viewAll, label: 'View all accounts' } : { type: 'blocked', reason: 'unknown_page' };
      }
      const read = goal.target.kind;
      if (read !== 'balances' && read !== 'deposits') return { type: 'blocked', reason: 'unknown_page' };
      const cfg = SECTIONS[read];
      const headerSel = `app-one-view ${cfg.section} > div.header`;
      const header = one(doc, headerSel);
      if (!header) return { type: 'blocked', reason: 'unknown_page' };
      // The sections are an accordion: a click on a closed header opens it (and closes the other).
      if (!header.classList.contains('header-open')) return { type: 'click', selector: headerSel, label: cfg.label };
      const body = `app-one-view ${cfg.section} > div.body`;
      if (!doc.querySelector(body)) return { type: 'waitFor', condition: { kind: 'selector', selector: body }, timeoutMs: 10_000, label: 'SBI accounts' };
      return { type: 'ready' };
    },

    /**
     * Logout, one click per call: the feedback popup's Skip, the confirmation's "Yes, go ahead", the
     * open menu's Logout, or the phone menu. Each click inside a dialog lets only that dialog through.
     * Nothing under any other dialog is clicked.
     */
    logout(page: ParsedPage, c: Classification): Action | null {
      if (c.view !== 'accounts' && c.view !== 'home') return null;
      const doc = page.doc;
      if (one(doc, SEL.feedbackSkip)) return { type: 'click', selector: SEL.feedbackSkip, label: 'Skip', blockers: blockersExcept('app-feedback-popup-end-state') };
      if (one(doc, SEL.logoutYes)) return { type: 'click', selector: SEL.logoutYes, label: 'Yes, go ahead', blockers: blockersExcept('app-logout-popup2') };
      if (doc.querySelector(SEL.menuOpen)) {
        return one(doc, SEL.menuLogout) ? { type: 'click', selector: SEL.menuLogout, label: 'Logout', blockers: blockersExcept('#offcanvasWithBackdrop') } : null;
      }
      if (visibleDialogs(doc).length > 0) return null;
      return one(doc, SEL.menu) ? { type: 'click', selector: SEL.menu, label: 'Menu' } : null;
    },

    recoverUrl(): string | null {
      return null;
    },

    // The username and password (autofill: filled once; auto: filled, then the CAPTCHA, then Login).
    loginForm(page: ParsedPage, c: Classification): LoginForm | null {
      if (c.view !== 'login') return null;
      const doc = page.doc;
      if (doc.querySelectorAll(SEL.username).length !== 1 || doc.querySelectorAll(SEL.password).length !== 1) return null;
      const form: LoginForm = { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit };
      if (doc.querySelectorAll(SEL.captchaInput).length === 1 && doc.querySelectorAll(SEL.captchaImage).length === 1) {
        form.captcha = { input: SEL.captchaInput, image: SEL.captchaImage };
      }
      return form;
    },

    // Six one-digit boxes in the OTP dialog, typed one digit each in auto, then Proceed.
    otpForm(page: ParsedPage, c: Classification): CodeForm | null {
      if (c.view !== 'otp') return null;
      const doc = page.doc;
      const boxes = Array.from(doc.querySelectorAll(`${SEL.otpDialog} ${SEL.otpBox}`));
      if (boxes.length !== 6 || !boxes.every((b) => b.parentElement === boxes[0].parentElement && b.getAttribute('maxlength') === '1')) return null;
      if (Array.from(boxes[0].parentElement?.children ?? []).some((e) => e.tagName === 'INPUT' && !boxes.includes(e))) return null;
      if (doc.querySelectorAll(SEL.otpProceed).length !== 1) return null;
      const each = boxes.map((_, i) => `${SEL.otpDialog} ${SEL.otpBox}:nth-of-type(${i + 1})`);
      // Typed inside the OTP dialog: that dialog is let through, any other still refuses each act.
      return { input: each[0], boxes: each, submit: SEL.otpProceed, blockers: blockersExcept('dff-mpin-dialog') };
    },

    captchaForm(): CaptchaForm | null {
      return null;
    },

    extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
      if (target.kind !== 'balances' && target.kind !== 'deposits') return [];
      if (visibleDialogs(page.doc).length > 0) return unreadable(target);
      const rows = readSection(page.doc, target.kind);
      if (!rows) return unreadable(target);
      const mine = rows.filter((r) => r.primary);
      if (target.kind === 'balances') return mine.map((r) => accountHolding(r.last4, r.kind as 'savings' | 'current', r.rupees));
      const deposits: DepositRow[] = mine.map((r) => ({ amountRupees: r.rupees, maturityDate: r.maturityDate, last4: r.last4 }));
      return depositHoldings(deposits);
    },
  };
}

/** SBI's origin, login page and limits are the registry's (lib/providers/registry.ts). */
export const sbiAdapter: ProviderAdapter = makeSbiAdapter(providerById('sbi') as ProviderEntry);

export { SEL as SBI_SEL };
