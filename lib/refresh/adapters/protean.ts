/**
 * Protean CRA (formerly NSDL CRA): the NPS record keeper.
 *
 * Everything Protean-specific lives in this file and in __fixtures__/protean. This is the part of
 * the reader that does not depend on Protean's pages: how a tier's numbers are read and checked.
 * The page part (classify, next, logout, selectors) is written from kupraki's scrubbed capture of
 * Protean's subscriber site (2026-12-17):
 *
 *   /CRA/ (PRAN, password, CAPTCHA, a checkbox, Submit, posted to
 *   https://cra.nps-proteantech.in/CRA/LogonPwd.do) --> /CRA/LogonPwdSuccess.do (a Location
 *   Monitoring notice on top: the reader taps its Cancel) --> Account Statement > Holding Statement
 *   --> /CRA/SOTAccountDetails.do (every tier on one page) --> Logout --> /CRA/Log-Off.do.
 *
 * - Every login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types
 *   the saved PRAN and password into the PRAN form once (Protean's script reads the password from
 *   that field before the post); the person types the CAPTCHA, ticks the checkbox and taps Submit.
 *   In auto the app ticks the checkbox (one tap per page load, which the snapshot cannot show
 *   afterwards), types the PRAN and password, asks the CAPTCHA in the app (2 or 4 characters seen; its picture
 *   copied from the PRAN form) and taps Submit. No refused-password or wrong-CAPTCHA page has been
 *   seen: the sign-in form shown again after Submit is taken as a refusal, and a page the reader
 *   does not know stops the login. Every login control is the PRAN form's own: the page holds the
 *   same CAPTCHA picture and Submit in its other, hidden forms.
 * - The menu's links are script calls with one-time ID and getName values. The reader clicks the
 *   menu item and never builds a URL. recoverUrl is null.
 * - Protean sends the same HTML to a phone and a desktop: one layout.
 *
 * No real page goes into git, not even a scrubbed one (kupraki, 2026-12-17). The committed
 * fixtures are pages written by hand in the real pages' shape, with made-up names, numbers and
 * dates. The real scrubbed pages stay outside the repo and are checked only by a local test that
 * reads their folder from NPS_CAPTURE_DIR (protean-capture.local.test.ts) and skips without it.
 *
 * Rules kept here, not in the engine:
 * - One holding per scheme per tier (kind nps_scheme, category nps), with its units, NAV and value.
 * - A tier is saved whole or not at all. It is refused when any scheme's value is not its units
 *   times its NAV within the rounding the page's own decimals allow, when the schemes do not add up
 *   to the tier's total to the paisa, when a scheme repeats, when a number does not read, or when
 *   the total is 0 (what a page that has not finished loading shows).
 * - A scheme is known by its pension fund and asset class, from PFRDA's public scheme names. A name
 *   that does not match refuses the tier: nothing is guessed.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable, isHiddenShell } from '../dom';
import { npsHoldings, type NpsSchemeRow } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, ReadTarget, View } from '../types';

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

/** PFRDA's pension fund managers, by the words their scheme names start with. Order matters: longest first. */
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
 * The key of a scheme from its public name, for example "SBI Pension Fund Scheme E - Tier I" gives
 * "sbi-e". The name must name one known fund and one asset class (E, C, G or A), or this is null.
 * Protean's holding page writes "NPS TRUST- A/C <FUND> ... SCHEME <class> - TIER I POP".
 */
export function schemeKey(name: string): string | null {
  // Protean prefixes the trust's account: "NPS TRUST- A/C <FUND> ... SCHEME <class> - TIER I POP".
  const n = name.replace(/\s+/g, ' ').trim().toLowerCase().replace(/^nps trust\s*-?\s*a\/c\s+/, '');
  const fund = FUNDS.find(([re]) => re.test(n));
  const classes = [...n.matchAll(/\bscheme\s*(?:-\s*)?([ecga])\b/g)].map((m) => m[1]);
  if (!fund || classes.length !== 1) return null;
  return `${fund[1]}-${classes[0]}`;
}

/** The tier a name or heading names: "Tier I" or "Tier II", or null for neither or both. */
export function tierOf(label: string): 1 | 2 | null {
  const one = /\btier[\s-]*(?:i|1)\b/i.test(label);
  const two = /\btier[\s-]*(?:ii|2)\b/i.test(label);
  return one === two ? null : one ? 1 : 2;
}

export interface SchemeLine {
  name: string;
  units: string;
  nav: string;
  value: string;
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

/**
 * One tier's schemes as holdings, or null when anything is in doubt: a line that does not read,
 * an unknown or repeated scheme, a value that is not units times NAV within rounding, or a sum that
 * is not the tier's total to the paisa. A total of 0 is refused too.
 */
export function readTier(tier: 1 | 2, lines: readonly SchemeLine[], totalRaw: string): HoldingRead[] | null {
  const total = parseAmount(totalRaw);
  if (lines.length === 0 || !Number.isFinite(total) || total <= 0) return null;
  const rows: NpsSchemeRow[] = [];
  const keys = new Set<string>();
  let sum = 0;
  for (const l of lines) {
    const key = schemeKey(l.name);
    const units = parseDecimal(l.units);
    const nav = parseDecimal(l.nav);
    const value = parseAmount(l.value);
    if (!key || keys.has(key) || !units || !nav || !Number.isFinite(value)) return null;
    keys.add(key);
    const valuePaise = Math.round(value * 100);
    const expectPaise = units.value * nav.value * 100;
    if (Math.abs(valuePaise - expectPaise) > allowedDiffPaise(units, nav)) return null;
    sum += valuePaise;
    rows.push({ tier, key, units: units.value, navRupees: nav.value, valueRupees: value });
  }
  if (sum !== Math.round(total * 100)) return null;
  return npsHoldings(rows);
}

// ---- The holding page (Account Statement > Holding Statement, /CRA/SOTAccountDetails.do) ----

/** The holding table's columns, in order, as Protean heads them (whitespace folded). */
export const SUMMARY_HEADERS = [
  'Scheme Name',
  'Total Units',
  'Blocked Units',
  'Free Units',
  'NAV (Rs.)',
  'Amount (Rs.)',
  'Amount in Transition (Rs.)',
  'Total Value of Scheme (Rs.)',
] as const;

/** Each section's title (td.pageheading), what it is, and whether the reader may save it. */
const SECTIONS: readonly { title: RegExp; tier: 1 | 2 | null }[] = [
  { title: /^Tier I Account Holding Summary$/, tier: 1 },
  { title: /^Tier II Account Holding Summary$/, tier: 2 },
  // Never seen holding anything: a section here with rows refuses the read.
  { title: /^Tier II Tax Saver Account Holding Summary$/, tier: null },
  { title: /^Tier I Pension Scheme \([^()]*\)$/, tier: null },
];

const fold = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Units as whole ten-thousandths (4 decimals), so sums are exact; NaN when it does not read. */
function tenThousandths(raw: string): number {
  const d = parseDecimal(raw);
  return d ? Math.round(d.value * 1e4) : NaN;
}

/** Rows of a table that belong to it, not to a table inside it. */
function ownRows(table: Element): Element[] {
  return Array.from(table.querySelectorAll('tr')).filter((tr) => tr.closest('table') === table);
}

/**
 * One section's "Account Summary" table: 'empty' when it says "No Record Found", the tier's
 * holdings when every check passes, or null on any doubt. A blocked unit or an amount in
 * transition refuses it too: how Protean values those is not known.
 */
export function readSummaryTable(tier: 1 | 2, table: Element): HoldingRead[] | 'empty' | null {
  const rows = ownRows(table);
  const title = rows.shift();
  if (!title || !/^Account Summary( For Current Schemes)?$/.test(fold(title))) return null;
  const rest = rows.map((tr) => Array.from(tr.children).filter((c) => c.tagName === 'TD'));
  if (rest.length === 1 && rest[0].length === 1 && fold(rest[0][0]) === 'No Record Found') return 'empty';
  const [head, ...body] = rest;
  if (!head || head.length !== SUMMARY_HEADERS.length || head.some((c, i) => fold(c) !== SUMMARY_HEADERS[i])) return null;
  const totalRow = body.pop();
  if (!totalRow || totalRow.length !== 7 || fold(totalRow[0]) !== 'Total' || totalRow[0].getAttribute('colspan') !== '2') return null;
  if ([1, 3, 5].some((i) => fold(totalRow[i]) !== '')) return null;
  if (body.length === 0) return null;
  const lines: SchemeLine[] = [];
  let units = 0;
  let amount = 0;
  for (const cells of body) {
    if (cells.length !== 8 || cells.some((c) => !c.classList.contains('tabledetails4'))) return null;
    const [name, total, blocked, free, nav, amt, transit, value] = cells.map(fold);
    if (tierOf(name) !== tier) return null;
    // Blocked units or an amount in transition refuse the tier. A cell that does not read is NaN, and NaN !== 0, so it refuses too.
    if (tenThousandths(blocked) !== 0 || parseAmount(transit) !== 0) return null;
    const u = tenThousandths(total);
    if (!Number.isFinite(u) || u !== tenThousandths(free)) return null;
    const a = Math.round(parseAmount(amt) * 100);
    if (!Number.isFinite(a) || a !== Math.round(parseAmount(value) * 100)) return null;
    units += u;
    amount += a;
    lines.push({ name, units: total, nav, value });
  }
  // The Total row: units under Free Units, then Amount and Total Value.
  if (units !== tenThousandths(fold(totalRow[2])) || amount !== Math.round(parseAmount(fold(totalRow[4])) * 100)) return null;
  return readTier(tier, lines, fold(totalRow[6]));
}

/** The tier status table: "Active" or not, per tier heading. Null when it does not read. */
function tierStatus(doc: Document): Map<string, string> | null {
  for (const table of Array.from(doc.querySelectorAll('table.new_tableb'))) {
    const rows = ownRows(table).map((tr) => Array.from(tr.children).map(fold));
    const status = rows.find((r) => r[0] === 'Status');
    if (!status) continue;
    const head = rows[0];
    if (!head || head.length !== status.length) return null;
    return new Map(head.map((h, i) => [h, status[i]] as [string, string]).slice(1));
  }
  return null;
}

/**
 * Every tier on the holding page, or null on any doubt: an unknown or repeated section, a section
 * without exactly one summary table, rows under a tier that is not Active or under a section the
 * reader does not save, no Tier I, or nothing to save at all. One PRAN only (td#pranno once).
 */
export function readHoldingPage(doc: Document): HoldingRead[] | null {
  if (doc.querySelectorAll('td#pranno').length !== 1) return null;
  const heads = Array.from(doc.querySelectorAll('td.pageheading'));
  const seen = new Set<number>();
  const status = tierStatus(doc);
  if (!status) return null;
  const out: HoldingRead[] = [];
  let tier1 = false;
  for (const [i, head] of heads.entries()) {
    const k = SECTIONS.findIndex((x) => x.title.test(fold(head)));
    if (k < 0 || seen.has(k)) return null;
    seen.add(k);
    const next = heads[i + 1];
    // The section's tables: after its heading and before the next one, in document order.
    const tables = Array.from(doc.querySelectorAll('table.table-newnorow')).filter(
      (t) =>
        (head.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
        (!next || (next.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING) !== 0),
    );
    const summaries = tables.filter((t) => /^Account Summary( For Current Schemes)?$/.test(fold(t.querySelector('td.tdColumnDetails'))));
    if (summaries.length !== 1) return null;
    const tier = SECTIONS[k].tier;
    const read = readSummaryTable(tier ?? 1, summaries[0]);
    if (read === null) return null;
    if (tier === 1) tier1 = true;
    if (read === 'empty') continue;
    if (tier === null || status.get(tier === 1 ? 'Tier I' : 'Tier II') !== 'Active') return null;
    out.push(...read);
  }
  return tier1 && out.length > 0 ? out : null;
}

// ---- The pages and the flow ----

/** Protean's origin, login page and limits are the registry's (lib/providers/registry.ts). */
const ENTRY = providerById('protean_cra') as ProviderEntry;

/** Paths on cra.nps-proteantech.in, without any ;jsessionid. Log-Off.do is the page after logout, so it counts as logged out. */
const PRE_LOGIN_PATHS = [/^\/CRA\/?$/, /^\/CRA\/LogonPwd\.do$/, /^\/CRA\/Log-Off\.do$/];
const POST_LOGIN_PATHS = [/^\/CRA\/LogonPwdSuccess\.do$/, /^\/CRA\/LogonHome\.do$/, /^\/CRA\/SOTAccountDetails\.do$/];

/** Selectors, all from kupraki's capture (2026-12-17). One place to change when Protean changes its markup. */
const SEL = {
  // The subscriber login: PRAN, password, CAPTCHA and a checkbox, then Submit (a real form post).
  loginForm: 'form[name="logonPwdForm"]',
  // The page has two forms named logonPwdForm (kupraki's capture, 2026-12-17): the PRAN one is the
  // one holding passwordId1, so the user ID is the one in that form.
  username: 'form[name="logonPwdForm"]:has(input[id="passwordId1"]) input[name="userID"]',
  password: 'form[name="logonPwdForm"] input[id="passwordId1"]',
  captchaInput: 'form[name="logonPwdForm"]:has(input[id="passwordId1"]) input[id="captchaVal"]',
  captchaImage: 'form[name="logonPwdForm"]:has(input[id="passwordId1"]) td[id="captcha"] img.captch_img',
  loginSubmit: 'form[name="logonPwdForm"]:has(input[id="passwordId1"]) input.submitbutton[type="submit"]',
  // The PRAN form's terms checkbox, ticked before Submit (auto only).
  terms: 'form[name="logonPwdForm"]:has(input[id="passwordId1"]) input[type="checkbox"][name="terms"]',
  // Logged-in pages: the header's Logout (a script link whose path is /Log-Off) and the menu.
  logout: 'td.welcome-txt a[href*="/Log-Off"]',
  menuTop: '[id="myslidemenu"] ul.nav > li:nth-of-type(3) > a',
  holdingLink: '[id="myslidemenu"] ul.nav > li:nth-of-type(3) > ul > li:nth-of-type(3) > a',
  // The holding page.
  holdingTitle: 'span[id="tableheader1"]',
  pran: 'td[id="pranno"]',
  // The Location Monitoring notice after login, and its Cancel.
  locationNotice: '[id="geolocationTagMsg"]',
  locationCancel: '[id="geolocationTagMsg"] input[type="button"][value="Cancel"]',
  popups: 'div.popupContainer',
  dialog: '[role="dialog"]:not(dialog), [role="alertdialog"]:not(dialog), [aria-modal="true"]:not(dialog), dialog[open]',
} as const;

const NOT_HIDDEN = [':not([hidden])', ':not([aria-hidden="true"])', ':not([style*="display: none"])', ':not([style*="display:none"])'].join('');

/**
 * Sent with every action: the host refuses to act while one of these is drawn. Protean's notices are
 * div.popupContainer, shown by an inline display:block. The container has no box of its own, so
 * its children are the ones matched.
 */
const DIALOGS = ['[role="dialog"]:not(dialog)', '[role="alertdialog"]:not(dialog)', '[aria-modal="true"]:not(dialog)', 'dialog[open]'].map((d) => `${d}${NOT_HIDDEN}`);
const BLOCKERS: readonly string[] = [`div.popupContainer${NOT_HIDDEN} > div`, ...DIALOGS];
/** The same, with the Location Monitoring notice let through: only for its own Cancel. */
const CANCEL_BLOCKERS: readonly string[] = [`div.popupContainer:not([id="geolocationTagMsg"])${NOT_HIDDEN} > div`, ...DIALOGS];

const SECURITY_TEXT = /(reset|change|update) your password|password (has )?expired|unusual activity|suspicious/i;

function pathOf(url: string): { origin: string; path: string } | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? { origin: u.origin, path: u.pathname.split(';')[0] } : null;
  } catch {
    return null;
  }
}

/** A notice is shown when its container carries no hiding markup. */
function shownPopups(doc: Document): Element[] {
  return Array.from(doc.querySelectorAll(SEL.popups)).filter((p) => isActionable(p) && !isHiddenShell(p));
}

function shownDialogs(doc: Document): Element[] {
  return [...shownPopups(doc), ...Array.from(doc.querySelectorAll(SEL.dialog)).filter((d) => isActionable(d) && !isHiddenShell(d))];
}

function isLoggedIn(doc: Document): boolean {
  return doc.querySelectorAll(SEL.logout).length === 1;
}

/** A forced password change or a warning: a notice that says so, or a password field on a logged-in page. */
function isSecurityPrompt(doc: Document): boolean {
  if (shownDialogs(doc).some((d) => SECURITY_TEXT.test(fold(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(isActionable);
}

function isHoldingPage(doc: Document): boolean {
  return fold(doc.querySelector(SEL.holdingTitle)) === 'Statement of Holding for NPS' && doc.querySelector(SEL.pran) !== null;
}

function classifyView(doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  if (isLoggedIn(doc)) return isHoldingPage(doc) ? 'accounts' : 'home';
  if (doc.querySelector(SEL.loginForm) && doc.querySelector(SEL.username)) return 'login';
  return 'unknown';
}

/** The Holding Statement menu item, only where the menu reads as captured. */
function holdingLink(doc: Document): Element | null {
  const top = doc.querySelectorAll(SEL.menuTop);
  const link = doc.querySelectorAll(SEL.holdingLink);
  if (top.length !== 1 || link.length !== 1) return null;
  return fold(top[0]) === 'Account Statement' && fold(link[0]) === 'Holding Statement' ? link[0] : null;
}

/** A holding the engine refuses (NaN amount): the read fails instead of saving part of a list. */
const UNREADABLE: HoldingRead = { ...npsHoldings([{ tier: 1, key: 'unreadable', units: 0, navRupees: 0, valueRupees: 0 }])[0], valuePaise: NaN };

export const proteanAdapter: ProviderAdapter = {
  provider: ENTRY.id,
  pathWords: ['CRA', 'LogonPwd.do', 'LogonPwdSuccess.do', 'LogonHome.do', 'SOTAccountDetails.do', 'Log-Off.do'],
  actionLabels: ['Close the location notice', 'Holding statement', 'Log out', 'Tick the terms box'],
  displayName: ENTRY.displayName,
  targets: ['holdings'],
  origins: ENTRY.origins,
  loginUrl: ENTRY.loginUrl as string,
  maintenancePages: ENTRY.maintenancePages,
  // Protean sends the same HTML to a phone and a desktop, and its logged-in pages set no viewport.
  layouts: ['desktop'],
  views: ['login', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: ENTRY.maxLoginMode,
  handsOverAfterFill: true,
  maxCaptchaAttempts: ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: ENTRY.loginAttemptLimit,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    return { view: classifyView(page.doc), layout: 'desktop' };
  },

  urlState(url: string): UrlState {
    const p = pathOf(url);
    if (!p || !ENTRY.origins.includes(p.origin)) return 'unknown';
    if (POST_LOGIN_PATHS.some((r) => r.test(p.path))) return 'post_login';
    if (PRE_LOGIN_PATHS.some((r) => r.test(p.path))) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    const doc = page.doc;
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return { type: 'blocked', reason: 'unknown_page' };
      // During a read this is the login page again (an ended session lands on /CRA/): session_lost.
      case 'login': {
        // In auto the terms box is ticked first, once on this page (the snapshot cannot show a tick).
        const terms = doc.querySelectorAll(SEL.terms);
        if (goal.kind === 'login' && goal.mode === 'auto' && terms.length === 1 && isActionable(terms[0]) && !terms[0].hasAttribute('checked') && !(goal.tapped ?? []).includes(SEL.terms)) {
          return { type: 'click', selector: SEL.terms, label: 'Tick the terms box' };
        }
        return { type: 'needs_user', kind: 'login' };
      }
    }
    if (goal.kind === 'login') return { type: 'ready' };
    // The Location Monitoring notice after login is closed with its Cancel, never "I Agree".
    // Any other notice stops the read.
    const shown = shownDialogs(doc);
    if (shown.length === 1 && shown[0].matches(SEL.locationNotice)) {
      const cancel = doc.querySelectorAll(SEL.locationCancel);
      return cancel.length === 1 && isActionable(cancel[0])
        ? { type: 'click', selector: SEL.locationCancel, label: 'Close the location notice', blockers: CANCEL_BLOCKERS }
        : { type: 'blocked', reason: 'unknown_page' };
    }
    if (shown.length > 0) return { type: 'blocked', reason: 'unknown_page' };
    if (c.view === 'accounts') return { type: 'ready' };
    // Another logged-in page: Account Statement > Holding Statement. The submenu sits off screen
    // (left: -99999em), not hidden, so it can be clicked without opening it.
    return holdingLink(doc) ? { type: 'click', selector: SEL.holdingLink, label: 'Holding statement' } : { type: 'blocked', reason: 'unknown_page' };
  },

  // The header's Logout on any logged-in page, unless a notice is up. Protean asks no confirmation.
  logout(page: ParsedPage, c: Classification): Action | null {
    if (c.view !== 'accounts' && c.view !== 'home') return null;
    if (shownDialogs(page.doc).length > 0) return null;
    const links = page.doc.querySelectorAll(SEL.logout);
    return links.length === 1 && isActionable(links[0]) && fold(links[0]) === 'Logout' ? { type: 'click', selector: SEL.logout, label: 'Log out' } : null;
  },

  // Every logged-in URL carries one-time ID and getName values: never load a guessed one.
  recoverUrl(): string | null {
    return null;
  },

  // In autofill the engine types the PRAN and password here once; the CAPTCHA and checkbox are the person's.
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login') return null;
    const doc = page.doc;
    if (!doc.querySelector(SEL.username) || !doc.querySelector(SEL.password) || doc.querySelectorAll(SEL.loginSubmit).length !== 1) return null;
    const form: LoginForm = { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit };
    if (doc.querySelectorAll(SEL.captchaInput).length === 1 && doc.querySelectorAll(SEL.captchaImage).length === 1) {
      // No fixed length: the site showed 4 characters (2026-12-17) and 2 (emulator run, 2026-12-26).
      // Without one, a picture that cannot be copied into the app stops the login (layout_changed).
      form.captcha = { input: SEL.captchaInput, image: SEL.captchaImage };
    }
    return form;
  },

  // No OTP was asked on the PRAN and password login.
  otpForm(): CodeForm | null {
    return null;
  },

  // The CAPTCHA is in the login form, not on a page of its own.
  captchaForm(): CaptchaForm | null {
    return null;
  },

  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    if (shownDialogs(page.doc).length > 0 || !isHoldingPage(page.doc)) return [UNREADABLE];
    return readHoldingPage(page.doc) ?? [UNREADABLE];
  },
};

export { SEL as PROTEAN_SEL };
