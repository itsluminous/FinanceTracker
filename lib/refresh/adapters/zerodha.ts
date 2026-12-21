/**
 * Zerodha, through Kite on the web (kite.zerodha.com).
 *
 * Everything specific to Zerodha lives in this file and in __fixtures__/zerodha. The checks that do
 * not depend on its pages (ISINs, units times price, section totals) are shared with the depository
 * readers in lib/refresh/demat.ts. The saved pages in __fixtures__/zerodha are hand-written
 * (make-synthetic.py) in the shape Kite served on 2026-12-18. Kite's own pages are not in git, not
 * even scrubbed (kupraki, 2026-12-17), and are checked only by zerodha-capture.local.test.ts on
 * kupraki's machine, from ZERODHA_CAPTURE_DIR:
 *
 *   / (user ID and password, then the app code or "Problem with Mobile App Code?" and an SMS or
 *   email OTP, all on the same page) --> /dashboard, with Kite's "Disclosures" notice on top -->
 *   Holdings --> the All tab (/holdings/all): one table of every holding, the same at both widths.
 *
 * Kite is one Vue app: every page change after login is a route change, and the holdings arrive by
 * XHR from the same origin. At phone width the top menu and the market watch are not drawn, and the
 * menu button opens a list that holds Holdings and Logout.
 *
 * Rules kept here, not in the engine:
 * - Every login mode (registry maxLoginMode auto). In autofill (handsOverAfterFill) the app types
 *   the saved user ID and password into Kite's sign-in form once; the person taps Login and types
 *   the app code or OTP on the 2FA step Kite draws on the same page (its field reuses the id
 *   userid as a number field, which the username selector never matches), and the app taps
 *   nothing until the URL says logged in. In auto the app types the user ID and password, taps
 *   Login, asks the app code or OTP in the app, types it and taps Continue. No refused-password
 *   page has been seen: the sign-in form shown again after Login is taken as a refusal, and a page
 *   the reader does not know stops the login. The app presses no key: Kite's keys open order
 *   windows, and the fill's keyup carries no key.
 * - Kite is a trading site. The reader taps only the menu button, the Holdings link, the All tab and
 *   Logout. It never taps a holding's symbol (it opens the sell window), a row, the market watch,
 *   a sort button, the search, Authorisation, Family, Analytics, Download, Basket or anything else.
 *   A shown order window, basket or other dialog stops the step (blockers, and the same check here).
 * - The "Disclosures" notice after login has one button, "I understand". The app never taps it, in
 *   any mode. It asks the person to (the page reads as a login step until it closes, waitsOnLoginSteps),
 *   and during a read it stops.
 * - Only the signed-in person's holdings are read, and the sink saves them only for that person's
 *   own member. Kite shows one account per login and no family switch, so every row uses the one
 *   account key below. At phone width Kite does not show the client ID, so it cannot be the key.
 * - The All tab is read, so a holding of any kind is seen. One holding per security, ref
 *   `0000-<ISIN>`, kind from zerodhaKind below, with units, price and value. Any row whose kind,
 *   cells or numbers are in doubt refuses the whole read: the sink closes a position a read no
 *   longer shows (saveMyHoldings), so a row left out would read as sold.
 * - Kite does not say a row's kind. It is told from the ISIN and the symbol only (see zerodhaKind).
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable } from '../dom';
import { readDematSection, type DematKind, type DematLine } from '../demat';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, Layout, ReadTarget, View } from '../types';

/** The registry's entry: origins, login page and limits come from there. */
export const ZERODHA_ENTRY: ProviderEntry = (() => {
  const e = providerById('zerodha');
  if (!e) throw new Error('zerodha is not in the provider registry');
  return e;
})();

/** A holding's label, not an action's (the log's label list holds only actions). */
const SHARE_LABEL = 'Share';

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const ZERODHA_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'demat_share', label: SHARE_LABEL, valuePaise: NaN };

/** The account key in every ref: Kite shows one account per login. */
export const KITE_ACCOUNT = '0000';

/** What the page shows about one row, as the adapter found it. Raw text, already trimmed. */
export interface ZerodhaInstrument {
  isin: string;
  /** The trading symbol as Kite shows it, with any series suffix (`-BE`). Empty for a fund. */
  symbol: string;
  /** For a mutual fund row only: the category the page shows (Equity, Debt, Gold). */
  fundCategory?: string;
  /** Which part of the page the row is in: Kite's holdings table, or a fund list. */
  section: 'stocks' | 'funds';
}

/** Series under which a listed share trades: the normal market and the trade-for-trade segment. */
const SHARE_SERIES = new Set(['', 'EQ', 'BE']);

/** A symbol that names an exchange traded fund: ETF or BEES in it, or SBI's SETF at its start. */
const ETF_MARK = /ETF|BEES|^SETF/;
/** Words of an Indian equity index in an ETF's symbol (kupraki: equity index ETFs count as equity funds). */
const EQUITY_INDEX = /NIFTY|NIF50|NIFBK|NN50|SENSEX|BSE|JUNIOR|NEXT50|MIDCAP|MID150|SMALLCAP|SMLCAP|BANK|BNK|CPSE|PSU|PHARMA|INFRA|MOMENTUM|ALPHA|LOWVOL|QUALITY|VALUE/;
/** Words of any other ETF: debt, liquid, gold, silver or an index outside India. These are never equity. */
const NOT_EQUITY = /LIQUID|GILT|BOND|BBETF|SDL|GSEC|DEBT|SILVER|SILV|GOLD|NASDAQ|MON100|MAFANG|FANG|HNGSNG|HANGSENG|HKTECH|NYSE|SP500|MASPTOP|INTL|GLOBAL|CHINA|N100/;

/**
 * The kind a Zerodha row is saved as, or null when the reader cannot say, which refuses the read.
 * Decided from the ISIN and the symbol, never from a security's name:
 * - INE with security type 01 (fully paid equity shares, ISIN characters 8 and 9) and no series, EQ
 *   or BE: a listed share (demat_share). Another INE security (a debenture, a partly paid share) is null.
 * - IN00 with a symbol starting SGB, and no series or GB: a sovereign gold bond (gold_bond).
 * - INF with a symbol that names gold and not silver: a gold ETF (gold_etf).
 * - INF with an ETF symbol that names an Indian equity index and nothing else: an equity index ETF,
 *   counted as an equity mutual fund (fund_equity, kupraki's answer).
 * - Any other ETF (debt, liquid, silver, outside India), any other prefix: null.
 * - A fund row (INF) with category Equity, Debt or Gold: fund_equity, fund_debt or fund_gold. A
 *   hybrid, index or other fund is null.
 */
export function zerodhaKind(row: ZerodhaInstrument): Exclude<DematKind, 'other'> | null {
  const isin = row.isin.trim().toUpperCase();
  if (row.section === 'funds') {
    if (!isin.startsWith('INF')) return null;
    const c = (row.fundCategory ?? '').trim().toLowerCase();
    if (c === 'equity') return 'fund_equity';
    if (c === 'debt') return 'fund_debt';
    if (c === 'gold') return 'fund_gold';
    return null;
  }
  const m = /^([A-Z0-9&]{1,20})(?:-([A-Z0-9]{1,3}))?$/.exec(row.symbol.trim().toUpperCase());
  if (!m) return null;
  const [, base, series = ''] = m;
  if (isin.startsWith('INE')) return SHARE_SERIES.has(series) && isin.slice(7, 9) === '01' ? 'demat_share' : null;
  if (isin.startsWith('IN00')) return /^SGB[A-Z0-9]+$/.test(base) && (series === '' || series === 'GB') ? 'gold_bond' : null;
  if (isin.startsWith('INF') && (series === '' || series === 'EQ')) {
    if (/GOLD/.test(base) && !/SILV/.test(base)) return 'gold_etf';
    if (ETF_MARK.test(base) && EQUITY_INDEX.test(base) && !NOT_EQUITY.test(base)) return 'fund_equity';
  }
  return null;
}

/**
 * Whether text holds a Zerodha client ID shape (two or three capital letters, then four to six
 * digits) other than the capture's placeholder AA0000 or another all-zero one. For the local
 * capture test only: a saved page must hold no client ID anywhere, not even in an id or a path.
 * Capitals only: Zerodha shows client IDs in capitals, and lowercase letters with digits are common
 * in generated class names and file hashes. A client ID in page text is caught anyway, because the
 * scrub check refuses any digit 1 to 9 in text.
 */
export function holdsClientId(text: string): boolean {
  return /(?<![A-Za-z0-9])[A-Z]{2,3}(?!0+(?![0-9]))[0-9]{4,6}(?![0-9A-Za-z])/.test(text);
}

/** One holding row as the page shows it: raw cell text. */
export interface ZerodhaRow extends ZerodhaInstrument {
  units: string;
  price: string;
  value: string;
}

/**
 * One section's rows as holdings, or null when anything is in doubt: a row whose kind zerodhaKind
 * cannot name, or any check readDematSection makes (ISIN, units times price, the section's total to
 * the paisa). An empty section is null too.
 */
export function readZerodhaSection(rows: readonly ZerodhaRow[], totalRaw: string): HoldingRead[] | null {
  if (rows.length === 0) return null;
  const lines: DematLine[] = [];
  for (const r of rows) {
    const kind = zerodhaKind(r);
    if (kind === null) return null;
    lines.push({ account: KITE_ACCOUNT, isin: r.isin.trim().toUpperCase(), kind, units: r.units, price: r.price, value: r.value });
  }
  return readDematSection(lines, totalRaw);
}

// ---- the pages ---------------------------------------------------------------

const ORIGIN = 'https://kite.zerodha.com';
const PRE_LOGIN_PATHS = [/^\/$/];
/** Kite's logged-in routes: the menu's pages. The reader reads only /holdings/all. */
const POST_LOGIN_PATHS = [/^\/dashboard\/?$/, /^\/holdings(?:\/(?:all|equity|mutualfund))?\/?$/, /^\/(?:marketwatch|orders|positions|bids|funds|profile)\/?$/];

/** Selectors, all from kupraki's capture (2026-12-18). One place to change when Kite changes its markup. */
const SEL = {
  // The login page: user ID and password, then the 2FA step drawn on the same page.
  username: 'input#userid[type="text"]',
  password: 'input#password[type="password"]',
  loginSubmit: 'form button.button-orange.wide[type="submit"]',
  twofa: 'form.twofa-form',
  // The 2FA step's one number field and its Continue.
  twofaInput: 'form.twofa-form input[type="number"]',
  twofaSubmit: 'form.twofa-form button[type="submit"]',
  // Every logged-in page: the account menu's button (User profile on a desktop, Main menu on a phone).
  menuButton: 'nav.user-nav > button.btn-plain.dropdown-label',
  menu: 'div.dropdown-nav[id^="account-nav-items"]',
  menuHoldings: 'div.dropdown-nav[id^="account-nav-items"] ul.mobile-nav a[href="/holdings"]',
  menuLogout: 'div.dropdown-nav[id^="account-nav-items"] a[href="/logout"]',
  // The desktop top menu.
  topNav: 'nav.app-nav',
  topHoldings: 'nav.app-nav a[href="/holdings"]',
  // The holdings page.
  tabs: 'nav.page-nav.inner-page-nav',
  allTab: 'nav.page-nav.inner-page-nav a[href="/holdings/all"]',
  table: 'table[aria-label="Holdings"]',
  heading: 'div.data-table-header h3.page-title',
  // The notice after login, and what an order or basket window mounts into.
  disclosure: 'dialog.risk-disclosure-modal-modal[open]',
  openDialog: 'dialog[open]',
  orderWindow: 'div.order-window-wrapper',
  baskets: 'div.basket-window, div.orders-basket',
} as const;

/** The holdings table's header, in order: each cell's class and its label. */
const COLUMNS: readonly [string, string][] = [
  ['instrument', 'Instrument'],
  ['quantity', 'Qty.'],
  ['average-price', 'Avg. cost'],
  ['last-price', 'LTP'],
  ['invested', 'Invested'],
  ['current-value', 'Cur. val'],
  ['pnl', 'P&L'],
  ['net-change', 'Net chg.'],
  ['day-change', 'Day chg.'],
  ['col-menu', ''],
];

/**
 * Sent with every action: the host refuses to act while one of these is drawn. Any open dialog
 * (the notice, the search, a settings box), and anything an order or basket window mounts. The
 * order window's live region (a status span) and its closed search dialog are always there and draw nothing.
 */
const BLOCKERS: readonly string[] = [
  SEL.openDialog,
  `${SEL.orderWindow} > :not(span[role="status"]):not(dialog:not([open]))`,
  'div.basket-window > *',
  'div.orders-basket > *',
];

const SECURITY_TEXT = /(reset|change|update) your password|password (has )?expired|unusual activity|suspicious|too many attempts/i;

const fold = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function pathOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.origin === ORIGIN ? u.pathname : null;
  } catch {
    return null;
  }
}

function isLoggedIn(doc: Document): boolean {
  return doc.querySelectorAll(SEL.menuButton).length === 1;
}

/** An order window, a basket, or a dialog other than the notice after login, as the markup shows them. */
function orderOrDialogShown(doc: Document): boolean {
  if (Array.from(doc.querySelectorAll(SEL.openDialog)).some((d) => !d.matches(SEL.disclosure))) return true;
  for (const w of Array.from(doc.querySelectorAll(SEL.orderWindow))) {
    for (const ch of Array.from(w.children)) {
      if (ch.matches('span[role="status"]') || (ch.tagName === 'DIALOG' && !ch.hasAttribute('open'))) continue;
      return true;
    }
  }
  return Array.from(doc.querySelectorAll(SEL.baskets)).some((b) => b.children.length > 0 || fold(b) !== '');
}

function isSecurityPrompt(doc: Document): boolean {
  if (Array.from(doc.querySelectorAll(SEL.openDialog)).some((d) => SECURITY_TEXT.test(fold(d)))) return true;
  if (!isLoggedIn(doc)) return false;
  return Array.from(doc.querySelectorAll('input[type="password" i]')).some(isActionable);
}

/** The All tab of the holdings page, with its table. */
function isAllHoldings(url: string, doc: Document): boolean {
  if (pathOf(url)?.replace(/\/$/, '') !== '/holdings/all') return false;
  const tab = doc.querySelectorAll(SEL.allTab);
  return tab.length === 1 && tab[0].getAttribute('aria-current') === 'page' && doc.querySelectorAll(SEL.table).length === 1;
}

/** A page with no top menu is the phone layout. Kite's login pages are the same at both widths, so they read as phone pages. */
function layoutOf(doc: Document): Layout {
  return doc.querySelector(SEL.topNav) ? 'desktop' : 'mobile';
}

function classifyView(url: string, doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  if (isLoggedIn(doc)) {
    // The notice after login is answered by the person: the login is not done until it closes.
    if (doc.querySelector(SEL.disclosure)) return 'login';
    return isAllHoldings(url, doc) ? 'accounts' : 'home';
  }
  // The sign-in form, the 2FA step drawn in its place, or the logged-out page (it keeps the password field).
  if (doc.querySelector(SEL.password) || doc.querySelector(SEL.twofa)) return 'login';
  return 'unknown';
}

/** Exactly one actionable element for `selector` whose text is `text`, or null. */
function one(doc: Document, selector: string, text: string): Element | null {
  const els = doc.querySelectorAll(selector);
  return els.length === 1 && isActionable(els[0]) && fold(els[0]) === text ? els[0] : null;
}

const menuOpen = (doc: Document) => doc.querySelectorAll(SEL.menu).length === 1;

/** The 2FA step: one number field and one Continue, on a page that is not logged in. */
function twofaForm(doc: Document): CodeForm | null {
  if (isLoggedIn(doc) || doc.querySelectorAll(SEL.twofa).length !== 1) return null;
  return doc.querySelectorAll(SEL.twofaInput).length === 1 && doc.querySelectorAll(SEL.twofaSubmit).length === 1 ? { input: SEL.twofaInput, submit: SEL.twofaSubmit } : null;
}

/**
 * The holdings table's rows as raw cells, the heading's count text and the footer total, or null
 * when the table is not exactly as captured: the header, each row's ten cells, an instrument cell
 * that holds only its symbol link (a tag such as T1 or Pledged would be something more), a heading
 * of "Holdings" and a count, and a footer total. holdingsTable also checks the count.
 */
export function holdingsCells(doc: Document): { rows: ZerodhaRow[]; count: string; total: string } | null {
  const tables = doc.querySelectorAll(SEL.table);
  if (tables.length !== 1) return null;
  const table = tables[0];
  const heads = Array.from(table.querySelectorAll(':scope > thead > tr > th'));
  if (heads.length !== COLUMNS.length || heads.some((th, i) => !th.classList.contains(COLUMNS[i][0]) || fold(th) !== COLUMNS[i][1])) return null;
  const trs = Array.from(table.querySelectorAll(':scope > tbody > tr'));
  const rows: ZerodhaRow[] = [];
  for (const tr of trs) {
    const tds = Array.from(tr.children);
    if (tds.length !== COLUMNS.length || tds.some((td, i) => td.tagName !== 'TD' || !td.classList.contains(COLUMNS[i][0]))) return null;
    const cell = tds[0];
    const links = Array.from(cell.children);
    if (links.length !== 1 || !links[0].matches('a.initial') || links[0].children.length !== 1 || !links[0].children[0].matches('span')) return null;
    const symbol = fold(links[0].children[0]);
    if (fold(cell) !== symbol) return null;
    rows.push({ isin: tr.getAttribute('data-uid') ?? '', symbol, section: 'stocks', units: fold(tds[1]), price: fold(tds[3]), value: fold(tds[5]) });
  }
  // The heading: "Holdings" and "(N)", N the number of rows.
  const heading = doc.querySelectorAll(SEL.heading);
  if (heading.length !== 1) return null;
  const parts = Array.from(heading[0].querySelectorAll(':scope > span')).map(fold);
  if (parts.length !== 2 || parts[0] !== 'Holdings') return null;
  const foot = Array.from(table.querySelectorAll(':scope > tfoot > tr'));
  if (foot.length !== 1 || fold(foot[0].querySelector(':scope > td.last-price')) !== 'Total') return null;
  const totals = foot[0].querySelectorAll(':scope > td.current-value');
  if (totals.length !== 1) return null;
  return { rows, count: parts[1], total: fold(totals[0]) };
}

/** holdingsCells, when the heading's count is the number of rows. */
export function holdingsTable(doc: Document): { rows: ZerodhaRow[]; total: string } | null {
  const t = holdingsCells(doc);
  return t && t.count === `(${t.rows.length})` ? { rows: t.rows, total: t.total } : null;
}

/** Every holding on Kite's All tab, or null on any doubt. */
export function readKiteHoldings(doc: Document): HoldingRead[] | null {
  const t = holdingsTable(doc);
  return t ? readZerodhaSection(t.rows, t.total) : null;
}

export const zerodhaAdapter: ProviderAdapter = {
  provider: ZERODHA_ENTRY.id,
  pathWords: ['dashboard', 'holdings', 'all', 'equity', 'mutualfund'],
  actionLabels: ['Open the menu', 'Holdings', 'All holdings', 'the holdings list', 'Log out'],
  displayName: ZERODHA_ENTRY.displayName,
  targets: ['holdings'],
  origins: ZERODHA_ENTRY.origins,
  loginUrl: ZERODHA_ENTRY.loginUrl as string,
  maintenancePages: ZERODHA_ENTRY.maintenancePages,
  layouts: ['desktop', 'mobile'],
  views: ['login', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: ZERODHA_ENTRY.maxLoginMode,
  handsOverAfterFill: true,
  // In auto: the Disclosures notice after login is a login step the person answers.
  waitsOnLoginSteps: true,
  maxCaptchaAttempts: ZERODHA_ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: ZERODHA_ENTRY.loginAttemptLimit,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    return { view: classifyView(page.url, page.doc), layout: layoutOf(page.doc) };
  },

  urlState(url: string): UrlState {
    const p = pathOf(url);
    if (p === null) return 'unknown';
    if (POST_LOGIN_PATHS.some((r) => r.test(p))) return 'post_login';
    if (PRE_LOGIN_PATHS.some((r) => r.test(p))) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    const doc = page.doc;
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return { type: 'blocked', reason: 'unknown_page' };
      case 'login':
        // Logged in with the notice up: the person taps "I understand" while signing in. During a
        // read it stops the step. On the login page itself, during a read, the session ended.
        if (isLoggedIn(doc) && goal.kind !== 'login') return { type: 'blocked', reason: 'unknown_page' };
        // The 2FA step Kite draws in place of the form: a code the app asks for in auto.
        if (goal.kind === 'login' && !isLoggedIn(doc) && twofaForm(doc)) return { type: 'needs_user', kind: 'otp' };
        return { type: 'needs_user', kind: 'login' };
    }
    if (orderOrDialogShown(doc)) return { type: 'blocked', reason: 'unknown_page' };
    if (goal.kind === 'login') return { type: 'ready' };
    if (c.view === 'accounts') {
      // The rows arrive by XHR after the route changes: wait for the first one.
      if (doc.querySelectorAll(`${SEL.table} > tbody > tr`).length > 0) return { type: 'ready' };
      return { type: 'waitFor', condition: { kind: 'selector', selector: `${SEL.table} > tbody > tr` }, timeoutMs: 10_000, label: 'the holdings list' };
    }
    // Another holdings tab: open All.
    const path = pathOf(page.url)?.replace(/\/$/, '') ?? '';
    if (path.startsWith('/holdings')) return one(doc, SEL.allTab, 'All') ? { type: 'click', selector: SEL.allTab, label: 'All holdings' } : { type: 'blocked', reason: 'unknown_page' };
    // Any other logged-in page: Holdings, from the top menu on a desktop, from the menu on a phone.
    if (c.layout === 'desktop') return one(doc, SEL.topHoldings, 'Holdings') ? { type: 'click', selector: SEL.topHoldings, label: 'Holdings' } : { type: 'blocked', reason: 'unknown_page' };
    if (menuOpen(doc)) return one(doc, SEL.menuHoldings, 'Holdings') ? { type: 'click', selector: SEL.menuHoldings, label: 'Holdings' } : { type: 'blocked', reason: 'unknown_page' };
    return doc.querySelectorAll(SEL.menuButton).length === 1 && isActionable(doc.querySelector(SEL.menuButton) as Element)
      ? { type: 'click', selector: SEL.menuButton, label: 'Open the menu' }
      : { type: 'blocked', reason: 'unknown_page' };
  },

  // The menu button, then its Logout, on any logged-in page with nothing shown on top. Kite asks no confirmation.
  logout(page: ParsedPage, c: Classification): Action | null {
    if (c.view !== 'accounts' && c.view !== 'home') return null;
    const doc = page.doc;
    if (orderOrDialogShown(doc) || doc.querySelector(SEL.disclosure)) return null;
    if (menuOpen(doc)) return one(doc, SEL.menuLogout, 'Logout') ? { type: 'click', selector: SEL.menuLogout, label: 'Log out' } : null;
    const btn = doc.querySelectorAll(SEL.menuButton);
    return btn.length === 1 && isActionable(btn[0]) ? { type: 'click', selector: SEL.menuButton, label: 'Open the menu' } : null;
  },

  // The reader never loads a URL of its own on a logged-in page: every page comes from a tap.
  recoverUrl(): string | null {
    return null;
  },

  // In autofill the engine types the user ID and password here once; Login is the person's tap.
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login' || isLoggedIn(page.doc)) return null;
    const doc = page.doc;
    if (!doc.querySelector(SEL.username) || !doc.querySelector(SEL.password) || !doc.querySelector(SEL.loginSubmit)) return null;
    return { username: SEL.username, password: SEL.password, submit: SEL.loginSubmit };
  },

  // The 2FA step's field and Continue (auto). In autofill and typing the person types the code on Kite's page.
  otpForm(page: ParsedPage): CodeForm | null {
    return twofaForm(page.doc);
  },

  captchaForm(): CaptchaForm | null {
    return null;
  },

  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    const doc = page.doc;
    if (classifyView(page.url, doc) !== 'accounts' || orderOrDialogShown(doc)) return [ZERODHA_UNREADABLE];
    return readKiteHoldings(doc) ?? [ZERODHA_UNREADABLE];
  },
};

export { SEL as ZERODHA_SEL, BLOCKERS as ZERODHA_BLOCKERS };
