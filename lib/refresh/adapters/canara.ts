/**
 * Canara Bank, through its retail net banking (online.canarabank.bank.in).
 *
 * Everything Canara-specific lives in this file and in __fixtures__/canara: when Canara changes a
 * page, the fix belongs here. The pages were captured on 2026-12-15 in a session kupraki logged in to
 * himself; they stay outside the repo, and __tests__/canara-capture.local.test.ts reads them there.
 * The pages in __fixtures__/canara are hand-written in their shape, with made-up values:
 *
 *   / --> /?module=login (User ID, Password, CAPTCHA, LOGIN) --> /?module=login&page=login-otp (one
 *   OTP box) --> /?module=customer (My Net Worth, with the app notice on top) --> the Menu button >
 *   Accounts & Services > Account Summary (the Current & Savings tab) --> its Term Deposits tab.
 *
 * Canara runs Oracle Banking Digital Experience: one Oracle JET app on one origin, where every page
 * change is an in-page change of the ?module=customer address and the data arrive by XHR. Only the
 * page is read. At phone width the app draws its own markup (a tab list and a card list instead of
 * the wide page's tables), so the reader reads the phone markup only: the app's WebView is phone
 * width, and the wide page is unknown to the reader.
 *
 * Rules kept here, not in the engine:
 * - Every login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types
 *   the saved user ID and password into the visible sign-in fields once (never the hidden
 *   "remembered" copies the page also holds); the person types the CAPTCHA, taps LOGIN and types
 *   the OTP, and the app taps nothing until the address says logged in. In auto the app types the
 *   user ID and password, asks the CAPTCHA in the app (its picture copied from the page), taps
 *   LOGIN, asks the OTP in the app, types it and taps Submit. A wrong CAPTCHA shows "Invalid Captcha
 *   Input" in the sign-in card (loginNotice): the CAPTCHA is asked again. No refused-password page has
 *   been seen: the sign-in form shown again after LOGIN otherwise is taken as a refusal, and any page
 *   the reader does not know stops the login, so nothing is tapped twice.
 * - What is read: the Account Summary's Current & Savings tab (balances) and its Term Deposits tab
 *   (deposits). The summary shows no holder, only a name, so every row is the signed-in person's own:
 *   Canara lists the accounts of the customer who logged in (kupraki has no joint Canara account).
 * - Any doubt refuses the whole target: the tab not the selected one, the card not the tab's card,
 *   a count on the card that is not the number of rows, or its two counts that differ, a row whose
 *   number, type, amount or date does not read, rows that do not add up to the card's total to the
 *   paisa, or two rows with the same last 4 digits. So part of a list is never saved as all of it.
 *   No balance row of the person's own is refused too. No deposit is fine.
 * - Element ids are matched as [id="..."]: Canara repeats some ids (two app notices, a dozen Ok
 *   buttons with one id), and a #id selector may see only the first.
 * - The only control on a dialog the reader taps is the Ok of Canara's own app notice ("Scan to
 *   Download Canara ai1 App"), which shows after login and blocks every tap under it. Any other
 *   dialog stops the read. Canara keeps more than thirty hidden notices in every page: a notice counts
 *   only once its window is shown (an inline display: flex), as the app shows them.
 * - Any logged-in page that is not My Net Worth or the Account Summary is unknown, and nothing on it
 *   is tapped. The reader taps only the Menu button, Accounts & Services, Account Summary, the two
 *   tabs, the notice's Ok and Logout.
 * - recoverUrl is null: the reader never loads an address of its own on a logged-in page.
 * - Logout is the header's Logout, with no confirm step (the app notice's Ok first, if it shows). The
 *   logged-out page keeps the ?module=customer address and shows a rating form, which is left alone.
 * - A missing element yields NaN or '' so the engine fails the step as layout_changed. Nothing is
 *   guessed. Selectors are data: the engine passes them to the host as arguments.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable } from '../dom';
import { accountHolding, depositHoldings, type DepositRow } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, ReadTarget, View } from '../types';

/** What the adapter takes from the registry entry. */
export type CanaraSite = Pick<ProviderEntry, 'id' | 'displayName' | 'origins' | 'loginUrl' | 'maintenancePages' | 'maxLoginMode' | 'maxCaptchaAttempts' | 'loginAttemptLimit'>;

/** The app notice that shows after login, while it is shown. */
const APP_NOTICE = 'div.modal-window[id="corpAppDownloadQRRetail"]:is([style*="display:flex"], [style*="display: flex"])';

/** Selectors, all from Canara's pages as captured 2026-12-15. One place to change when Canara changes its markup. */
const SEL = {
  // Login and OTP pages.
  username: '[id="login_username"] input[name="username"]',
  password: 'input[id="login_password|input"]',
  // The LOGIN oj-button's own button (kupraki's capture, 2026-12-15): the first of the two that
  // share its id (the second is Reset Login Password). Tapped in auto only.
  loginSubmit: 'div.button-container > div:first-child > oj-button[id="login-button"] > button',
  captchaInput: 'input[id="captchaid|input"]',
  captchaImage: 'img.customCaptcha',
  otp: 'input[id="otp|input"]',
  // The OTP page's Submit: the primary of the two oj-buttons that share the id "button".
  otpSubmit: 'oj-button.action-button-primary[id="button"] > button',
  // Every logged-in page.
  loggedIn: 'body.RETAIL',
  logout: 'a[aria-label="Logout"]',
  // The logged-out page keeps the logged-in body and header, and shows a rating form.
  rating: 'button.feedback-rating-button',
  ratingSubmit: '[id="next-button"]',
  // My Net Worth, the page after login.
  home: '.networth__heading',
  // The side menu, opened by the phone's floating Menu button.
  menu: 'button.floating-button.right[aria-label="Menu"]',
  menuOpen: 'nav[id="innerDrawer"].oj-offcanvas-open',
  menuAccounts: 'nav[id="innerDrawer"].oj-offcanvas-open a.oj-navigationlist-item-content[alt="Accounts & Services"]',
  menuSummary: 'nav[id="innerDrawer"].oj-offcanvas-open a.oj-navigationlist-item-content[alt="Account Summary"]',
  // The Account Summary at phone width: a tab per account type, the selected tab's card and its rows.
  tabs: 'ul.account-financial-summary-listView',
  tabBalances: 'ul.account-financial-summary-listView > li[id="CSA"] > a[role="tab"]',
  tabDeposits: 'ul.account-financial-summary-listView > li[id="TRD"] > a[role="tab"]',
  card: 'a.account-financial-summary-actionCard__link',
  list: 'oj-list-view[id="listview"].account-summary-list',
  row: 'oj-list-view[id="listview"].account-summary-list li.account-summary-list__items',
  // The app notice's Ok.
  appNoticeOk: `${APP_NOTICE} oj-button[id="pwdExpiryButton"] > button`,
} as const;

/** Each target's tab: its id on the tab list, the colour class of its card, and the label of a tap on it. */
const TABS = {
  balances: { id: 'CSA', card: 'colorCasa', tab: SEL.tabBalances, label: 'Current and savings' },
  deposits: { id: 'TRD', card: 'colorTd', tab: SEL.tabDeposits, label: 'Term deposits' },
} as const;
type ReadKind = keyof typeof TABS;

const NOT_HIDDEN = [
  ':not([hidden])',
  ':not([inert])',
  ':not([aria-hidden="true"])',
  ':not([style*="display: none"])',
  ':not([style*="display:none"])',
].join('');

/**
 * Dialogs. Canara's notices are .modal-window elements with a role=dialog inside, hidden by its
 * style sheet until the app gives the window an inline display: flex. So a window counts only when
 * shown, and a role=dialog counts only outside a window.
 */
const DIALOGS = [
  '.modal-window[style*="display:flex"]',
  '.modal-window[style*="display: flex"]',
  '[role="dialog"]:not(.modal-window *)',
  '[role="alertdialog"]:not(.modal-window *)',
  '[aria-modal="true"]:not(.modal-window *)',
  'dialog[open]',
];
const DIALOG_ANY = DIALOGS.join(', ');

/** Sent with every action: the host refuses to click while a dialog is rendered. */
const BLOCKERS: readonly string[] = DIALOGS.map((d) => `${d}${NOT_HIDDEN}`);

/** The blockers with the app notice let through, for the one tap on its Ok. */
const BLOCKERS_BUT_NOTICE: readonly string[] = DIALOGS.map((d) => `${d}:not([id="corpAppDownloadQRRetail"]):not([id="corpAppDownloadQRRetail"] *)${NOT_HIDDEN}`);

/** A forced password change, a lock, a device binding or an automation warning, as a dialog says it. */
const SECURITY_TEXT = /change (your )?password|password (has )?expired|unusual activity|suspicious|(account|user( id)?) (is |has been )?(locked|blocked|disabled)|register (this|your) device|bind (this|your) device/i;

/** An amount in Indian grouping ("2,10,500.25": a last group of 3, groups of 2 before it) or plain ("210500.25"). */
const AMOUNT = /^[0-9]{1,2}(?:,[0-9]{2})*,[0-9]{3}(?:\.[0-9]{1,2})?$|^[0-9]+(?:\.[0-9]{1,2})?$/;

function text(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * "₹ 2,10,500.25", "₹ 2,10,500.25 INR", "2,10,500.25 Cr" to 210500.25. "-₹ 1,500.00", "₹ -1,500.00"
 * or "1,500.00 Dr" to -1500. Two signs, a space inside the number, or anything else, is NaN.
 */
export function parseCanaraAmount(raw: string): number {
  // A space between two digits ("1 500.00") is not an amount: it is refused, not joined.
  if (/[0-9,.]\s+[0-9,.]/.test(raw)) return NaN;
  let s = raw.replace(/\s+/g, '').trim();
  let sign = 1;
  let signs = 0;
  s = s.replace(/inr$/i, '');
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

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

/** "31 Mar 2027" (as the summary shows a maturity date) to "2027-03-31". A date that does not exist, or anything else, is ''. */
export function parseCanaraDate(raw: string): string {
  const m = /^([0-9]{2}) ([A-Za-z]{3}) ([0-9]{4})$/.exec(raw.trim());
  const mon = m ? MONTHS[m[2].toLowerCase()] : undefined;
  if (!m || !mon) return '';
  const iso = `${m[3]}-${mon}-${m[1]}`;
  const back = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(back.getTime()) && back.toISOString().slice(0, 10) === iso ? iso : '';
}

export interface BalanceRow {
  kind: 'savings';
  last4: string;
  rupees: number;
}

/** The selected tab of the summary, by its id, or '' when not exactly one is selected. */
function selectedTab(doc: Document): string {
  const lists = doc.querySelectorAll(SEL.tabs);
  if (lists.length !== 1) return '';
  const sel = lists[0].querySelectorAll(':scope > li.oj-selected');
  if (sel.length !== 1) return '';
  const link = sel[0].querySelectorAll(':scope > a[role="tab"]');
  return link.length === 1 && link[0].getAttribute('aria-selected') === 'true' ? sel[0].id : '';
}

/** The selected tab's card: its count and its total, or null on any doubt. A tab with no account shows a line instead: count 0. */
function readCard(doc: Document, kind: ReadKind): { count: number; total: number } | null {
  const cards = doc.querySelectorAll(SEL.card);
  if (cards.length === 0 && kind === 'deposits') {
    // Canara's own "There is no active ... account." line, and no card and no row.
    const info = doc.querySelectorAll('div.accounts-action-card__info');
    return info.length === 1 && /^There is no active /.test(text(info[0])) && doc.querySelectorAll(SEL.row).length === 0 ? { count: 0, total: 0 } : null;
  }
  if (cards.length !== 1 || !isActionable(cards[0])) return null;
  const card = cards[0].querySelectorAll(`:scope > div.accounts-action-card.${TABS[kind].card}`);
  if (card.length !== 1) return null;
  const head = card[0].querySelectorAll(':scope div.accounts-action-card__header > span');
  if (head.length !== 2 || text(head[1]) !== 'Total Accounts') return null;
  const count = /^([0-9]{1,3})$/.exec(text(head[0]));
  const amounts = card[0].querySelectorAll('div.accounts-action-card-content-filmstrip__amount');
  const counted = Array.from(card[0].querySelectorAll('span')).map((s) => /^\(([0-9]{1,3}) Accounts?\)$/.exec(text(s))).filter(Boolean);
  if (!count || amounts.length !== 1 || counted.length !== 1 || counted[0]![1] !== count[1]) return null;
  const total = parseCanaraAmount(text(amounts[0]));
  return Number.isFinite(total) ? { count: Number(count[1]), total } : null;
}

/** One row's number (9 to 18 digits, and for a deposit a "-N" serial), cross-checked with its own details link. */
function rowNumber(row: Element, deposit: boolean): string {
  const ids = row.querySelectorAll('div.account-summary-list-items__party-id');
  if (ids.length !== 1) return '';
  const raw = text(ids[0]);
  const m = (deposit ? /^([0-9]{9,18})-[0-9]{1,3}$/ : /^([0-9]{9,18})$/).exec(raw);
  const links = Array.from(row.querySelectorAll('a[title^="Click to see details of "]'));
  if (!m || links.length === 0 || links.some((a) => a.getAttribute('title') !== `Click to see details of ${raw}`)) return '';
  return m[1];
}

/** A row's labelled amounts, in order: its labels must be exactly `labels`. */
function rowAmounts(row: Element, labels: readonly string[]): number[] | null {
  const names = Array.from(row.querySelectorAll('span.account-summary-list-items__bal-amt-text')).map(text);
  const values = Array.from(row.querySelectorAll('span.account-summary-list-items__amount')).map((v) => parseCanaraAmount(text(v)));
  if (names.length !== labels.length || names.some((n, i) => n !== labels[i]) || values.length !== labels.length) return null;
  return values.every(Number.isFinite) ? values : null;
}

/** The summary's rows, all shown, in one list. Null on any doubt. */
function summaryRows(doc: Document): Element[] | null {
  const lists = doc.querySelectorAll(SEL.list);
  if (lists.length !== 1 || !isActionable(lists[0])) return null;
  const rows = Array.from(doc.querySelectorAll(SEL.row));
  return rows.every(isActionable) ? rows : null;
}

/** Adds up rupees to the paisa. */
function paise(values: readonly number[]): number {
  return values.reduce((a, v) => a + Math.round(v * 100), 0);
}

/**
 * Every account on the Current & Savings tab, or null on any doubt: the tab not selected, its card
 * not there or its counts not the number of rows, no row, a row that does not read, an account type
 * other than savings, rows that do not add up to the card's total, or two with the same last 4.
 */
export function readBalances(doc: Document): BalanceRow[] | null {
  if (selectedTab(doc) !== TABS.balances.id) return null;
  const card = readCard(doc, 'balances');
  const rows = summaryRows(doc);
  if (!card || !rows || rows.length === 0 || rows.length !== card.count) return null;
  const out: BalanceRow[] = [];
  for (const row of rows) {
    const digits = rowNumber(row, false);
    const types = row.querySelectorAll('div.account-summary-list-items__description');
    const amounts = rowAmounts(row, ['Net Balance']);
    // "CANARA SB GENERAL": SB is a savings account. No current account was seen, so any other type refuses.
    if (!digits || types.length !== 1 || !/^CANARA SB\b/.test(text(types[0])) || !amounts) return null;
    // A bank account may be overdrawn, so it may read below 0 (the save allows it for bank balances only).
    out.push({ kind: 'savings', last4: digits.slice(-4), rupees: amounts[0] });
  }
  if (paise(out.map((r) => r.rupees)) !== Math.round(card.total * 100)) return null;
  const keys = out.map((r) => r.last4);
  return new Set(keys).size === keys.length ? out : null;
}

/**
 * Every term deposit on the Term Deposits tab, at its Principal Balance, or null on any doubt: the
 * tab not selected, its card not there or its counts not the number of rows, a row that does not
 * read, a maturity date that does not exist, an amount below 0, rows whose principal does not add up
 * to the card's total, or two with the same last 4. No deposit reads as an empty list.
 */
export function readDeposits(doc: Document): DepositRow[] | null {
  if (selectedTab(doc) !== TABS.deposits.id) return null;
  const card = readCard(doc, 'deposits');
  if (!card) return null;
  if (card.count === 0) return card.total === 0 && doc.querySelectorAll(SEL.row).length === 0 ? [] : null;
  const rows = summaryRows(doc);
  if (!rows || rows.length !== card.count) return null;
  const out: DepositRow[] = [];
  for (const row of rows) {
    const digits = rowNumber(row, true);
    const refs = row.querySelectorAll('div.account-summary-list-items__ref-no-text');
    const when = refs.length === 1 ? /^@ [0-9]{1,2}\.[0-9]{2}% \| Maturing on (.+)$/.exec(text(refs[0])) : null;
    const maturityDate = when ? parseCanaraDate(when[1]) : '';
    const amounts = rowAmounts(row, ['Principal Balance', 'Maturity Amount']);
    if (!digits || !maturityDate || !amounts || amounts[0] < 0 || amounts[1] < 0) return null;
    out.push({ amountRupees: amounts[0], maturityDate, last4: digits.slice(-4) });
  }
  if (paise(out.map((r) => r.amountRupees)) !== Math.round(card.total * 100)) return null;
  const keys = out.map((r) => r.last4);
  return new Set(keys).size === keys.length ? out : null;
}

/** A holding the engine refuses (NaN amount): the read fails instead of saving part of a list. */
function unreadable(target: ReadTarget): HoldingRead[] {
  if (target.kind === 'deposits') return depositHoldings([{ amountRupees: NaN, maturityDate: '', last4: '0000' }]);
  return [accountHolding('0000', null, NaN)];
}

/** Shown dialogs, outermost only. */
function visibleDialogs(doc: Document): Element[] {
  const all = Array.from(doc.querySelectorAll(DIALOG_ANY)).filter(isActionable);
  return all.filter((d) => !all.some((o) => o !== d && o.contains(d)));
}

/** The only shown dialog is Canara's app notice, with its Ok, and no warning in it. */
function onlyAppNotice(doc: Document): boolean {
  const shown = visibleDialogs(doc);
  return shown.length === 1 && shown[0].matches(APP_NOTICE) && !SECURITY_TEXT.test(text(shown[0])) && one(doc, SEL.appNoticeOk) !== null;
}

function isLoggedIn(doc: Document): boolean {
  return doc.querySelector(SEL.loggedIn) !== null && doc.querySelector(SEL.logout) !== null;
}

function isLoggedOut(doc: Document): boolean {
  return isLoggedIn(doc) && doc.querySelectorAll(SEL.rating).length > 0 && doc.querySelector(SEL.ratingSubmit) !== null;
}

function isSecurityPrompt(doc: Document): boolean {
  const shown = visibleDialogs(doc);
  if (shown.some((d) => SECURITY_TEXT.test(text(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  // A password box on the page, or in a shown dialog, means a password step. The hidden notices hold
  // password boxes too: their style sheet hides them, so only a shown one counts.
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(
    (i) => isActionable(i) && (!i.closest('.modal-window') || shown.some((d) => d.contains(i))),
  );
}

function classifyView(doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  if (!isLoggedIn(doc)) {
    const otp = doc.querySelector(SEL.otp);
    if (otp && isActionable(otp)) return 'otp';
    return doc.querySelector(SEL.username) && doc.querySelector(SEL.password) ? 'login' : 'unknown';
  }
  // The logged-out page: next() says the session is over, and logout() taps nothing on it.
  if (isLoggedOut(doc)) return 'home';
  if (doc.querySelector(SEL.tabs) && doc.querySelector(SEL.list)) return 'accounts';
  return Array.from(doc.querySelectorAll(SEL.home)).some((h) => text(h) === 'My Net Worth') ? 'home' : 'unknown';
}

/**
 * The sign-in card's error line, by its words: "Invalid Captcha Input" (kupraki's screenshot, emulator
 * run of 2026-12-26) is a wrong CAPTCHA. Only a shown line counts, in the sign-in card and outside
 * Canara's notice windows (it keeps dozens of hidden ones). No refused-password line is known yet,
 * so a refusal stays the sign-in form shown again (login_rejected).
 */
function loginNotice(doc: Document): 'wrong_captcha' | undefined {
  // The sign-in card's class on the real page (emulator inspection run, 2026-12-26).
  const card = doc.querySelector('.loginContainer');
  if (!card) return undefined;
  for (const el of Array.from(card.querySelectorAll('*'))) {
    if (el.children.length > 0 || el.closest('.modal-window, [role="dialog"], [role="alertdialog"], dialog')) continue;
    if (/^invalid\s+captcha(\s+input)?\.?$/i.test(text(el)) && isActionable(el)) return 'wrong_captcha';
  }
  return undefined;
}

function one(doc: Document, selector: string): Element | null {
  const all = doc.querySelectorAll(selector);
  return all.length === 1 && isActionable(all[0]) ? all[0] : null;
}

const blocked = (): Stage => ({ type: 'blocked', reason: 'unknown_page' });

/** The Account Summary is drawn for `kind`: its tab selected, its card shown, and rows of its own shape. */
function summaryReady(doc: Document, kind: ReadKind): boolean {
  if (selectedTab(doc) !== TABS[kind].id) return false;
  const cards = doc.querySelectorAll(`${SEL.card} > div.accounts-action-card.${TABS[kind].card}`);
  const rows = Array.from(doc.querySelectorAll(SEL.row));
  const ofDeposits = (r: Element) => r.querySelector('div.account-summary-list-items__ref-no-text') !== null;
  if (kind === 'balances') return cards.length === 1 && rows.length > 0 && !rows.some(ofDeposits);
  if (cards.length === 0) return doc.querySelectorAll('div.accounts-action-card__info').length === 1 && rows.length === 0;
  return cards.length === 1 && (rows.length === 0 || rows.every(ofDeposits));
}

/** The Canara adapter for one registry entry. */
export function makeCanaraAdapter(site: CanaraSite): ProviderAdapter {
  const origins = site.origins;
  const [main] = origins;
  return {
    provider: site.id,
    // Every Canara page is the root path: the page is in the query, which the log never keeps.
    pathWords: [],
    actionLabels: ['Close the app notice', 'Menu', 'Accounts and services', 'Account summary', 'Current and savings', 'Term deposits', 'Canara accounts', 'Log out'],
    displayName: site.displayName,
    targets: ['balances', 'deposits'],
    origins,
    loginUrl: site.loginUrl ?? '',
    maintenancePages: site.maintenancePages,
    layouts: ['mobile'],
    views: ['login', 'otp', 'home', 'accounts', 'security_prompt', 'unknown'],
    maxLoginMode: site.maxLoginMode,
    handsOverAfterFill: true,
    maxCaptchaAttempts: site.maxCaptchaAttempts,
    loginAttemptLimit: site.loginAttemptLimit,
    maxLogoutClicks: 2,
    blockers: BLOCKERS,

    classify(page: ParsedPage): Classification {
      const view = classifyView(page.doc);
      const notice = view === 'login' ? loginNotice(page.doc) : undefined;
      return notice ? { view, layout: 'mobile', notice } : { view, layout: 'mobile' };
    },

    /**
     * The root path only. ?module=login (and the bare start page) is before login, ?module=customer
     * after it. The logged-out page keeps ?module=customer: next() says the session is over there.
     */
    urlState(url: string): UrlState {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return 'unknown';
      }
      if (u.protocol !== 'https:' || u.origin !== main || u.pathname !== '/') return 'unknown';
      const mod = u.searchParams.getAll('module');
      if (mod.length === 0 && u.search === '') return 'pre_login';
      if (mod.length !== 1) return 'unknown';
      if (mod[0] === 'login') return 'pre_login';
      if (mod[0] === 'customer') return 'post_login';
      return 'unknown';
    },

    next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
      const doc = page.doc;
      switch (c.view) {
        case 'security_prompt':
          return { type: 'blocked', reason: 'security_prompt' };
        case 'unknown':
          return blocked();
        case 'otp':
          return { type: 'needs_user', kind: 'otp' };
        // During a read this is Canara's login page again: the engine fails the step as session_lost.
        case 'login':
          return { type: 'needs_user', kind: 'login' };
      }
      if (isLoggedOut(doc)) return { type: 'blocked', reason: 'session_lost' };
      if (goal.kind === 'login') return { type: 'ready' };
      if (visibleDialogs(doc).length > 0) {
        return onlyAppNotice(doc) ? { type: 'click', selector: SEL.appNoticeOk, label: 'Close the app notice', blockers: BLOCKERS_BUT_NOTICE } : blocked();
      }
      const read = goal.target.kind;
      if (read !== 'balances' && read !== 'deposits') return blocked();
      const tab = TABS[read];
      if (c.view === 'accounts') {
        // The tab is in the page: tapping it stays on the same page and site (seen in the capture).
        if (selectedTab(doc) !== tab.id) {
          if (read === 'balances') return one(doc, SEL.tabBalances) ? { type: 'click', selector: SEL.tabBalances, label: 'Current and savings' } : blocked();
          return one(doc, SEL.tabDeposits) ? { type: 'click', selector: SEL.tabDeposits, label: 'Term deposits' } : blocked();
        }
        if (summaryReady(doc, read)) return { type: 'ready' };
        // The data come by XHR after the tap: wait for this tab's card.
        return { type: 'waitFor', condition: { kind: 'selector', selector: `${SEL.card} > div.accounts-action-card.${tab.card}` }, timeoutMs: 15_000, label: 'Canara accounts' };
      }
      // My Net Worth: to the Account Summary through the side menu, one tap at a time.
      if (!doc.querySelector(SEL.menuOpen)) return one(doc, SEL.menu) ? { type: 'click', selector: SEL.menu, label: 'Menu' } : blocked();
      if (one(doc, SEL.menuSummary)) return { type: 'click', selector: SEL.menuSummary, label: 'Account summary' };
      const group = one(doc, SEL.menuAccounts);
      return group && group.getAttribute('aria-expanded') === 'false' ? { type: 'click', selector: SEL.menuAccounts, label: 'Accounts and services' } : blocked();
    },

    /**
     * Logout, one tap per call: the app notice's Ok if it shows, then the header's Logout. Nothing
     * under any other dialog is tapped, and nothing on the logged-out page.
     */
    logout(page: ParsedPage, c: Classification): Action | null {
      if (c.view !== 'home' && c.view !== 'accounts') return null;
      const doc = page.doc;
      if (isLoggedOut(doc)) return null;
      if (visibleDialogs(doc).length > 0) {
        return onlyAppNotice(doc) ? { type: 'click', selector: SEL.appNoticeOk, label: 'Close the app notice', blockers: BLOCKERS_BUT_NOTICE } : null;
      }
      return one(doc, SEL.logout) ? { type: 'click', selector: SEL.logout, label: 'Log out' } : null;
    },

    recoverUrl(): string | null {
      return null;
    },

    // The user ID and password (autofill: filled once; auto: filled, then the CAPTCHA, then LOGIN).
    loginForm(page: ParsedPage, c: Classification): LoginForm | null {
      if (c.view !== 'login') return null;
      const doc = page.doc;
      if (doc.querySelectorAll(SEL.username).length !== 1 || doc.querySelectorAll(SEL.password).length !== 1) return null;
      const form: LoginForm = { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit };
      if (doc.querySelectorAll(SEL.captchaInput).length === 1 && doc.querySelectorAll(SEL.captchaImage).length === 1) {
        // On a phone Canara draws a new picture once the user ID is typed (kupraki, 2026-12-26).
        form.captcha = { input: SEL.captchaInput, image: SEL.captchaImage, afterFields: true };
      }
      return form;
    },

    // One OTP box and the page's Submit.
    otpForm(page: ParsedPage, c: Classification): CodeForm | null {
      if (c.view !== 'otp') return null;
      const doc = page.doc;
      return doc.querySelectorAll(SEL.otp).length === 1 && doc.querySelectorAll(SEL.otpSubmit).length === 1 ? { input: SEL.otp, submit: SEL.otpSubmit } : null;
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

/** Canara's origins, login page and limits are the registry's (lib/providers/registry.ts). */
export const canaraAdapter: ProviderAdapter = makeCanaraAdapter(providerById('canara') as ProviderEntry);

export { SEL as CANARA_SEL };
