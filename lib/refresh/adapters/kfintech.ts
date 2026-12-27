/**
 * KFintech CRA's NPS subscriber site (nps.kfintech.in).
 *
 * Everything KFintech-specific lives in this file: when KFintech changes a page, the fix belongs here
 * and in __fixtures__/kfintech. kupraki asked for NPS only (2026-12-27): KFintech's mutual fund site
 * is another site with another login, and this reader never opens it. The pages were learned in one
 * session kupraki signed in to himself, on a phone (Chrome). The saved pages stay outside the repo and
 * are checked there by __tests__/kfintech-capture.local.test.ts; __fixtures__/kfintech holds
 * hand-written pages in their shape:
 *
 *   /Login/Login (PRAN, password, CAPTCHA, Login, posted by script) --> /LoginOTPVerify/LoginOTPVerify
 *   (the page sends the OTP and says so in an alert with OK; one OTP field and Verify OTP)
 *   --> /dashboard/dashboard/ (every tier's schemes) --> profile menu > Logout --> /login/login/.
 *
 * Rules kept here, not in the engine:
 * - Every login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types the
 *   saved PRAN and password into the sign-in form once (KFintech's script hashes the password from
 *   that field when Login is tapped). The person types the CAPTCHA, taps Login, closes the OTP alert,
 *   types the OTP and taps Verify OTP; the app taps nothing until KFintech shows a logged-in page. In
 *   auto the app types the PRAN and password, asks the CAPTCHA in the app (its picture copied from the
 *   page), taps Login, taps OK on the alert only when it says the OTP was sent, asks the OTP in the
 *   app, types it and taps Verify OTP.
 * - KFintech answers a refused sign-in with an alert on the sign-in page. No such alert was seen:
 *   one that names the CAPTCHA, a lock, or an invalid PRAN or password is read as that refusal, and
 *   any other alert stops the login, so nothing is tapped twice and no alert is closed by the app.
 *   One CAPTCHA try per run (registry maxCaptchaAttempts 1): a wrong one ends the login before the
 *   password is sent again. The PAN sign-in (PAN and date of birth) is not filled: the saved login
 *   is a PRAN.
 * - What is read: the dashboard's Tier I table, and Tier II's when that tier is active. One holding
 *   per scheme per tier (kind nps_scheme), with its units, NAV and value. The whole read is refused
 *   when any value is not its units times its NAV within the rounding the page's own decimals allow,
 *   when the schemes do not add up to the table's Total row to the paisa, when the Total row is not
 *   the Tier I summary's Current Valuation, when a scheme repeats or names another tier, when a name
 *   or number does not read, or when the total is 0. Nothing is guessed and part of a list is never
 *   saved as all of it.
 * - The scheme rules (PFRDA's pension funds and asset classes, and the rounding check) are copied
 *   from protean.ts on purpose, so a change for one record keeper never moves the other's reader.
 * - Logged-in links are plain addresses, but the reader still never loads one: from another
 *   logged-in page it taps the menu's Dashboard once. recoverUrl is null.
 * - Any popup on a logged-in page stops the read; nothing on it is tapped. The chat widget KFintech
 *   shows on every logged-in page is not a popup of the site and stops nothing (the host taps by
 *   script, so the widget cannot take a tap).
 * - A missing element yields NaN or '' so the engine fails the step as layout_changed; nothing is
 *   guessed. Selectors are data: the engine passes them to the host as arguments.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable, isHiddenShell } from '../dom';
import { npsHoldings, type NpsSchemeRow } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, PageNotice, ReadTarget, View } from '../types';

/** KFintech's origin, sign-in page and limits are the registry's (lib/providers/registry.ts). */
const ENTRY = providerById('kfintech') as ProviderEntry;
const ORIGINS: readonly string[] = ENTRY.origins;
const LOGIN_URL = ENTRY.loginUrl as string;

/** The site's paths. Its server matches them in any case and with or without a trailing slash. */
const PRE_LOGIN_PATHS = [/^\/login\/login\/?$/i, /^\/loginotpverify\/loginotpverify\/?$/i];
const DASHBOARD_PATH = /^\/dashboard\/dashboard\/?$/i;
const STATEMENT_PATH = /^\/transactionstatement\/holdingstatement\/?$/i;
const POST_LOGIN_PATHS = [DASHBOARD_PATH, STATEMENT_PATH];
/** Where KFintech sends an expired password (answer code 109). Never the menu's own Change Password. */
const SECURITY_PATHS = [/^\/security\/changepassword\/?$/i];

/** Selectors, all from the real pages (2026-12-27). One place to change when KFintech changes its markup. */
const SEL = {
  // Sign-in: the form is posted by the Login button's script. PAN mode renames the fields.
  loginForm: 'form.login-form',
  username: 'form.login-form input[id="txtUserName"][name="UserName"]',
  password: 'form.login-form input[id="txtPassword"][name="Password"][type="password"]',
  pranChosen: 'form.login-form input[id="rdoPRAN"][name="LoginType"][checked]',
  panChosen: 'form.login-form input[id="rdoPAN"][name="LoginType"][checked]',
  captchaInput: 'form.login-form input[id="Captcha"]',
  captchaImage: 'form.login-form img[id="CaptchaImage"]',
  loginSubmit: 'form.login-form button[id="SubmitGenerateOTP"]',
  // The OTP page: one field and Verify OTP (type=button; its script posts the form).
  otpForm: 'form.preLogin_Form',
  otpInput: 'form.preLogin_Form input[id="MobileOTP"]',
  otpVerify: 'form.preLogin_Form button[id="btnMobileOTP"]',
  // sweetalert 1.x: one shell per page, "hideSweetAlert" and display none while closed.
  alert: 'div.sweet-alert',
  alertOk: 'div.sweet-alert:not(.hideSweetAlert) div.sa-confirm-button-container > button.confirm',
  // Logged-in pages: the header's and the profile menu's Logout links, the menu and its button.
  logoutLink: 'a[href="/login/logout"]',
  profileButton: 'button[id="profileBtn"]',
  logout: 'div[id="dropdownMenu"].show > a.weblogout[href="/login/logout"]',
  dashboardLink: 'a[id="idDshd"][href="/dashboard/dashboard/"]',
  // The dashboard's tier tabs, their tables, and each tier's summary.
  tier1Tab: '[id="tier1-investments-tabs"]',
  tier2Tab: '[id="tier2-investments-tabs"]',
  tierTable: 'table.custom-table',
  tier1Summary: 'div.tier-section.tier-i-section table.tier-metrics-table',
  tier2Summary: 'div.tier-section.tier-ii-section table.tier-metrics-table',
  tier2Activate: 'a[href^="/TierTwoActivation/"]',
} as const;

/** A popup: sweetalert, remodal, Materialize's open modal, the e-CAS overlay, or a marked dialog. */
const DIALOGS = [
  'div.sweet-alert',
  '.remodal-wrapper',
  '.remodal-is-opened',
  '.modal.open',
  '.ecas-modal-overlay',
  '[role="dialog"]:not(dialog)',
  '[role="alertdialog"]:not(dialog)',
  '[aria-modal="true"]:not(dialog)',
  'dialog[open]',
];
/** What covers the page while a popup shows. */
const OVERLAYS = ['div.sweet-overlay', '.remodal-overlay', '.modal-overlay'];

const NOT_HIDDEN = [
  ':not([hidden])',
  ':not([inert])',
  ':not([aria-hidden="true"])',
  ':not([style*="display: none"])',
  ':not([style*="display:none"])',
].join('');

/** Sent with every action: the host refuses to act while any popup or its overlay is drawn. */
const BLOCKERS: readonly string[] = [...DIALOGS, ...OVERLAYS].map((d) => `${d}${NOT_HIDDEN}`);
/** The same with the alert and its overlay let through: only for the OK of the OTP-sent alert. */
const ALERT_OK_BLOCKERS: readonly string[] = [...DIALOGS, ...OVERLAYS].filter((d) => d !== 'div.sweet-alert' && d !== 'div.sweet-overlay').map((d) => `${d}${NOT_HIDDEN}`);

/** The alert the OTP page shows on load, word for word (KFintech's own script). */
const OTP_SENT = /^OTP has been sent to your registered Mobile Number\.?$/;
/** A forced password change or a warning, in a popup. The menu's "Change Password" link is not one. */
const SECURITY_TEXT = /(reset|change|update) your password|password (has |is )?expired|password will expire|unusual activity|suspicious/i;
const REFUSED_WORDS = /\b(invalid|incorrect|wrong|not valid|does not match|mismatch)\b/i;

function fold(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function one(doc: Document | Element, selector: string): Element | null {
  const all = doc.querySelectorAll(selector);
  return all.length === 1 ? all[0] : null;
}

function pathOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ORIGINS.includes(u.origin) ? u.pathname : null;
  } catch {
    return null;
  }
}

/** Popups showing, outermost only; a closed sweetalert shell or one whose markup hides it is not one. */
function visibleDialogs(doc: Document): Element[] {
  const all = Array.from(doc.querySelectorAll(DIALOGS.join(', '))).filter(
    (d) => isActionable(d) && !isHiddenShell(d) && !(d.matches(SEL.alert) && d.classList.contains('hideSweetAlert')),
  );
  return all.filter((d) => !all.some((o) => o !== d && o.contains(d)));
}

/** The text of the one sweetalert showing (its title and message), or null when none or another popup shows. */
function alertText(doc: Document, dialogs: readonly Element[]): string | null {
  if (dialogs.length !== 1 || !dialogs[0].matches(SEL.alert)) return null;
  const parts = Array.from(dialogs[0].querySelectorAll(':scope > h2, :scope > p')).map(fold).filter((t) => t !== '');
  return parts.join(' ');
}

/** A refused sign-in, by the alert's words; undefined when the words say none of these. */
function loginNotice(said: string): PageNotice | undefined {
  if (/captcha/i.test(said)) return 'wrong_captcha';
  if (/\block(ed)?\b/i.test(said)) return 'locked';
  if (REFUSED_WORDS.test(said)) return 'bad_credentials';
  return undefined;
}

function isLoggedIn(doc: Document): boolean {
  return doc.querySelector(SEL.logoutLink) !== null;
}

/** A forced password change or a warning: a popup that says so, or a password field on a logged-in page. */
function isSecurityPrompt(doc: Document): boolean {
  if (visibleDialogs(doc).some((d) => SECURITY_TEXT.test(fold(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(isActionable);
}

function classifyPage(page: ParsedPage): { view: View; notice?: PageNotice } {
  const doc = page.doc;
  const path = pathOf(page.url);
  if (path !== null && SECURITY_PATHS.some((p) => p.test(path))) return { view: 'security_prompt' };
  if (isSecurityPrompt(doc)) return { view: 'security_prompt' };
  const loggedIn = isLoggedIn(doc);
  if (!loggedIn && doc.querySelector(SEL.loginForm) && doc.querySelector(SEL.loginSubmit)) {
    const dialogs = visibleDialogs(doc);
    if (dialogs.length === 0) return { view: 'login' };
    // An alert after Login: a refusal the reader knows, or a page it does not.
    const said = alertText(doc, dialogs);
    const notice = said === null ? undefined : loginNotice(said);
    return notice ? { view: 'login', notice } : { view: 'unknown' };
  }
  if (!loggedIn && doc.querySelector(SEL.otpForm) && doc.querySelector(SEL.otpInput)) {
    const said = alertText(doc, visibleDialogs(doc));
    return said !== null && /\botp\b/i.test(said) && /\b(invalid|incorrect|wrong|expired|not valid|does not match|mismatch)\b/i.test(said) ? { view: 'otp', notice: 'wrong_otp' } : { view: 'otp' };
  }
  if (!loggedIn) return { view: 'unknown' };
  return { view: doc.querySelector(SEL.tier1Tab) ? 'accounts' : 'home' };
}

/** The OTP page's own alert that the code was sent, with its one OK showing. */
function otpSentAlert(doc: Document): boolean {
  const said = alertText(doc, visibleDialogs(doc));
  if (said === null || !OTP_SENT.test(said)) return false;
  const ok = one(doc, SEL.alertOk);
  return ok !== null && isActionable(ok) && fold(ok) === 'OK';
}

// ---- Numbers and schemes (copied from protean.ts; see the file comment) ----

/** An amount with Indian or plain grouping, optional rupee sign, at most 2 decimals. */
const AMOUNT = /^(?:[0-9]{1,3}(?:,[0-9]{2})*(?:,[0-9]{3})|[0-9]+)(?:\.[0-9]{1,2})?$/;
/** Units or a NAV: grouping as above, up to 4 decimals (NPS shows 4). */
const DECIMAL = /^(?:[0-9]{1,3}(?:,[0-9]{2})*(?:,[0-9]{3})|[0-9]+)(?:\.([0-9]{1,4}))?$/;

/** A number the page showed, with how many decimals it showed (they set the rounding allowed). */
export interface Shown {
  value: number;
  decimals: number;
}

function strip(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(/^(?:\u20b9|rs\.?|inr)\s*/i, '');
}

/** "1,23,456.78" to 123456.78. Anything else (a sign, words, a misplaced comma, empty) is NaN. */
export function parseAmount(raw: string): number {
  const s = strip(raw);
  if (!AMOUNT.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

/** Units or a NAV with up to 4 decimals, or null. */
export function parseDecimal(raw: string): Shown | null {
  const s = strip(raw);
  const m = DECIMAL.exec(s);
  if (!m) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? { value: n, decimals: m[1]?.length ?? 0 } : null;
}

/** PFRDA's pension fund managers, by the words their scheme names start with. */
const FUNDS: readonly [RegExp, string][] = [
  [/^aditya birla sun life\b/, 'absl'],
  [/^axis\b/, 'axis'],
  [/^dsp\b/, 'dsp'],
  [/^hdfc\b/, 'hdfc'],
  [/^icici prudential\b/, 'icici'],
  [/^kotak mahindra\b/, 'kotak'],
  [/^lic\b/, 'lic'],
  [/^max life\b/, 'max'],
  [/^sbi\b/, 'sbi'],
  [/^tata\b/, 'tata'],
  [/^uti\b/, 'uti'],
];

/**
 * The key of a scheme from the name KFintech shows, "NPS TRUST- A/C <FUND> ... SCHEME <class> - TIER I
 * POP": for example "sbi-e". The name must name one known fund and one asset class (E, C, G or A),
 * or this is null.
 */
export function schemeKey(name: string): string | null {
  const n = name.replace(/\s+/g, ' ').trim().toLowerCase().replace(/^nps trust\s*-?\s*a\/c\s+/, '');
  const fund = FUNDS.find(([re]) => re.test(n));
  const classes = [...n.matchAll(/\bscheme\s*(?:-\s*)?([ecga])\b/g)].map((m) => m[1]);
  if (!fund || classes.length !== 1) return null;
  return `${fund[1]}-${classes[0]}`;
}

/** The tier a scheme name names: "Tier I" or "Tier II", or null for neither or both. */
export function tierOf(label: string): 1 | 2 | null {
  const one = /\btier[\s-]*(?:i|1)\b/i.test(label);
  const two = /\btier[\s-]*(?:ii|2)\b/i.test(label);
  return one === two ? null : one ? 1 : 2;
}

/**
 * The most a shown value may differ from units times NAV, in paise: half a step of each shown
 * figure's last decimal, carried through the product, plus half a paisa for the value's own
 * rounding, rounded up.
 */
export function allowedDiffPaise(units: Shown, nav: Shown): number {
  const du = 0.5 * 10 ** -units.decimals;
  const dn = 0.5 * 10 ** -nav.decimals;
  const rupees = du * nav.value + dn * units.value + du * dn + 0.005;
  return Math.ceil(rupees * 100 + 1e-9);
}

// ---- The dashboard ----

/** The tier table's columns, in order, as KFintech heads them (whitespace folded). */
export const TIER_HEADERS = ['Scheme', 'Current NAV', 'Balance Units', 'Current Valuation'] as const;

/** One tier's table as holdings and its total in paise, or null when anything is in doubt. */
function readTierTable(tier: 1 | 2, table: Element): { holdings: HoldingRead[]; totalPaise: number } | null {
  // A line break in a head ("Current<br>Valuation") reads as a space.
  const heads = Array.from(table.querySelectorAll('thead th')).map((th) => Array.from(th.childNodes, (n) => (n.nodeName === 'BR' ? ' ' : (n.textContent ?? ''))).join('').replace(/\s+/g, ' ').trim());
  if (JSON.stringify(heads) !== JSON.stringify(TIER_HEADERS)) return null;
  const bodies = (table as HTMLTableElement).tBodies;
  if (!bodies || bodies.length !== 1) return null;
  const rows = Array.from(bodies[0].rows);
  if (rows.length < 2) return null;
  const cellsOf = (tr: HTMLTableRowElement) => (tr.cells.length === 4 && Array.from(tr.cells).every((c) => c.tagName === 'TD') ? Array.from(tr.cells).map(fold) : null);
  const last = cellsOf(rows[rows.length - 1]);
  if (!last || last[0] !== 'Total' || last[1] !== '' || last[2] !== '') return null;
  const total = parseAmount(last[3]);
  if (!Number.isFinite(total) || total <= 0) return null;
  const out: NpsSchemeRow[] = [];
  const keys = new Set<string>();
  let sum = 0;
  for (const tr of rows.slice(0, -1)) {
    const c = cellsOf(tr);
    if (!c) return null;
    const [name, navRaw, unitsRaw, valueRaw] = c;
    const key = schemeKey(name);
    const nav = parseDecimal(navRaw);
    const units = parseDecimal(unitsRaw);
    const value = parseAmount(valueRaw);
    if (!key || keys.has(key) || tierOf(name) !== tier || !nav || !units || !Number.isFinite(value)) return null;
    keys.add(key);
    const valuePaise = Math.round(value * 100);
    if (Math.abs(valuePaise - units.value * nav.value * 100) > allowedDiffPaise(units, nav)) return null;
    sum += valuePaise;
    out.push({ tier, key, units: units.value, navRupees: nav.value, valueRupees: value });
  }
  const totalPaise = Math.round(total * 100);
  return sum === totalPaise ? { holdings: npsHoldings(out), totalPaise } : null;
}

/**
 * The tier's summary agrees with its table: its one "Current Valuation" row is the table's total to
 * the paisa. With `required`, a summary that is not there refuses too.
 */
function summaryAgrees(doc: Document, selector: string, totalPaise: number, required: boolean): boolean {
  const tables = doc.querySelectorAll(selector);
  if (tables.length === 0) return !required;
  if (tables.length !== 1) return false;
  const rows = Array.from(tables[0].querySelectorAll('tr')).filter((tr) => fold(tr.firstElementChild) === 'Current Valuation');
  if (rows.length !== 1 || rows[0].children.length !== 2) return false;
  const shown = parseAmount(fold(rows[0].children[1]));
  return Number.isFinite(shown) && Math.round(shown * 100) === totalPaise;
}

/**
 * Every tier's schemes on the dashboard, or null when anything is in doubt. Tier II counts as empty
 * only when its tab holds its activation link and no table; a Tier II table is read in Tier I's shape.
 */
export function readDashboard(doc: Document): HoldingRead[] | null {
  const tab1 = one(doc, SEL.tier1Tab);
  const tab2 = one(doc, SEL.tier2Tab);
  if (!tab1 || !tab2) return null;
  const tables1 = tab1.querySelectorAll('table');
  if (tables1.length !== 1 || !tables1[0].matches(SEL.tierTable)) return null;
  const tier1 = readTierTable(1, tables1[0]);
  if (!tier1 || !summaryAgrees(doc, SEL.tier1Summary, tier1.totalPaise, true)) return null;
  const tables2 = tab2.querySelectorAll('table');
  if (tables2.length === 0) return tab2.querySelectorAll(SEL.tier2Activate).length === 1 ? tier1.holdings : null;
  if (tables2.length !== 1 || !tables2[0].matches(SEL.tierTable)) return null;
  const tier2 = readTierTable(2, tables2[0]);
  if (!tier2 || !summaryAgrees(doc, SEL.tier2Summary, tier2.totalPaise, false)) return null;
  return [...tier1.holdings, ...tier2.holdings];
}

/** A holding the engine refuses (NaN amount): the read fails instead of saving part of a list. */
const UNREADABLE: HoldingRead = { ...npsHoldings([{ tier: 1, key: 'unreadable', units: 0, navRupees: 0, valueRupees: 0 }])[0], valuePaise: NaN };

export const kfintechAdapter: ProviderAdapter = {
  provider: ENTRY.id,
  pathWords: ['Login', 'login', 'LoginOTPVerify', 'loginotpverify', 'dashboard', 'transactionstatement', 'holdingstatement', 'Security', 'ChangePassword', 'Error', 'Index'],
  actionLabels: ['OK', 'Dashboard', 'Profile menu', 'Logout'],
  displayName: ENTRY.displayName,
  targets: ['holdings'],
  origins: ORIGINS,
  loginUrl: LOGIN_URL,
  maintenancePages: ENTRY.maintenancePages,
  layouts: ['mobile'],
  views: ['login', 'otp', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: ENTRY.maxLoginMode,
  handsOverAfterFill: true,
  maxCaptchaAttempts: ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: ENTRY.loginAttemptLimit,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    const { view, notice } = classifyPage(page);
    return notice ? { view, layout: 'mobile', notice } : { view, layout: 'mobile' };
  },

  urlState(url: string): UrlState {
    const path = pathOf(url);
    if (path === null) return 'unknown';
    if (SECURITY_PATHS.some((p) => p.test(path))) return 'security_prompt';
    if (POST_LOGIN_PATHS.some((p) => p.test(path))) return 'post_login';
    if (PRE_LOGIN_PATHS.some((p) => p.test(path))) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    const doc = page.doc;
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return { type: 'blocked', reason: 'unknown_page' };
      // During a read this is the sign-in page again (Logout and an ended session land there):
      // the engine fails the step as session_lost.
      case 'login':
        return { type: 'needs_user', kind: 'login' };
      case 'otp':
        // A wrong code: the engine fails the step as otp_wrong and types nothing.
        if (c.notice === 'wrong_otp' || visibleDialogs(doc).length === 0) return { type: 'needs_user', kind: 'otp' };
        // The alert the page shows on load, saying the code was sent: its OK, and only that alert let through.
        // In the person's own sign-in (user_types, autofill) the alert is theirs to close.
        if (goal.kind === 'login' && goal.mode !== 'auto') return { type: 'needs_user', kind: 'login' };
        if (goal.kind === 'login' && otpSentAlert(doc)) return { type: 'click', selector: SEL.alertOk, label: 'OK', blockers: ALERT_OK_BLOCKERS };
        return { type: 'blocked', reason: 'unknown_page' };
    }
    if (goal.kind === 'login') return { type: 'ready' };
    // Any popup on a logged-in page stops the read before anything is read or tapped under it.
    if (visibleDialogs(doc).length > 0) return { type: 'blocked', reason: 'unknown_page' };
    if (c.view === 'accounts') return { type: 'ready' };
    // The holding statement: the menu's Dashboard, once. Any other logged-in page without the tier
    // tabs (the dashboard itself among them) is a page the reader does not know: tapping Dashboard
    // there could only load pages again, up to the engine's round limit.
    if (!STATEMENT_PATH.test(pathOf(page.url) ?? '')) return { type: 'blocked', reason: 'unknown_page' };
    const link = one(doc, SEL.dashboardLink);
    return link && isActionable(link) ? { type: 'click', selector: SEL.dashboardLink, label: 'Dashboard' } : { type: 'blocked', reason: 'unknown_page' };
  },

  // The profile menu's button, then its Logout, on a logged-in page with no popup. No confirmation.
  logout(page: ParsedPage, c: Classification): Action | null {
    if (c.view !== 'accounts' && c.view !== 'home') return null;
    const doc = page.doc;
    if (visibleDialogs(doc).length > 0) return null;
    const out = one(doc, SEL.logout);
    if (out && isActionable(out)) return { type: 'click', selector: SEL.logout, label: 'Logout' };
    const menu = one(doc, SEL.profileButton);
    return menu && isActionable(menu) ? { type: 'click', selector: SEL.profileButton, label: 'Profile menu' } : null;
  },

  // A page the reader does not know may be one KFintech requires: never load another address over it.
  recoverUrl(): string | null {
    return null;
  },

  // The PRAN sign-in form, with its CAPTCHA. Anything else (the PAN form, a missing field) is no form.
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login') return null;
    const doc = page.doc;
    for (const sel of [SEL.username, SEL.password, SEL.loginSubmit, SEL.pranChosen, SEL.captchaInput, SEL.captchaImage]) if (!one(doc, sel)) return null;
    if (doc.querySelector(SEL.panChosen)) return null;
    // The CAPTCHA field takes up to 35 characters; how many the picture shows is not stated, so no length.
    return { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit, captcha: { input: SEL.captchaInput, image: SEL.captchaImage } };
  },

  // One six-character field and Verify OTP, while no popup shows over them. Under a wrong-OTP alert
  // the form is still described: the engine then ends the step as otp_wrong before typing anything.
  otpForm(page: ParsedPage, c: Classification): CodeForm | null {
    if (c.view !== 'otp') return null;
    const doc = page.doc;
    if (c.notice !== 'wrong_otp' && visibleDialogs(doc).length > 0) return null;
    const input = one(doc, SEL.otpInput);
    const verify = one(doc, SEL.otpVerify);
    if (!input || !verify || input.getAttribute('maxlength') !== '6' || !isActionable(input) || !isActionable(verify)) return null;
    return { input: SEL.otpInput, submit: SEL.otpVerify };
  },

  // The CAPTCHA is in the sign-in form, not on a page of its own.
  captchaForm(): CaptchaForm | null {
    return null;
  },

  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    if (visibleDialogs(page.doc).length > 0) return [UNREADABLE];
    return readDashboard(page.doc) ?? [UNREADABLE];
  },
};

export { SEL as KFINTECH_SEL };
