/**
 * MF Central (app.mfcentral.com): every mutual fund folio held under the person's PAN, through CAMS
 * and KFintech, whichever platform bought it, and the fund units held in a demat account.
 *
 * Everything specific to MF Central lives in this file and in __fixtures__/mfcentral. The saved
 * pages there are hand-written (make-synthetic.py) in the shape MF Central served on 2026-12-19 to
 * the Android WebView's own user agent (kupraki's capture, which stays outside the repository). No
 * real page goes into git, not even a scrubbed one (kupraki, 2026-12-17). The real pages are
 * checked only by mfcentral-capture.local.test.ts on kupraki's machine, from MFCENTRAL_CAPTURE_DIR.
 *
 *   /investor/signin (an intro with "Login", then the PAN, the password and a reCAPTCHA) -->
 *   /investor/<step> (a security question) --> /portal/home (the dashboard, with notices on top at
 *   first). Then the menu's Portfolio (/portal/portfolio): the "SoA Holdings" and "Demat Holdings"
 *   tabs, each with a "Fund House wise Details" tab listing one card per fund house. A card opens
 *   /portal/<fund house>/<code>: that fund house's folio and one card per scheme, with its units,
 *   NAV and market value. The page's back arrow returns to the portfolio.
 *
 * MF Central is one React app: every page after login is a route change, and the holdings arrive
 * by XHR from services.mfcentral.com. The user agent picks the site, not the width, so there is one
 * layout.
 *
 * Rules kept here, not in the engine:
 * - Typing or filling (registry maxLoginMode autofill, handsOverAfterFill). The person taps "Login"
 *   on the sign-in intro; in autofill the app then types the saved PAN and password into the form
 *   once (only while it asks for a password, not an OTP), and the person ticks the reCAPTCHA, taps
 *   Sign In and answers the security question. The app taps nothing until the URL says logged in.
 *   Not fully automatic: the reCAPTCHA and the security answer are the person's. The notices MF
 *   Central shows on the dashboard after login are closed by the person while signing in; during a
 *   read a shown notice or menu stops the step.
 * - MF Central is a transaction and service site. The reader taps only the menu button and its
 *   Portfolio item, the SoA and Demat tabs, the "Fund House wise Details" tab, a fund house's card,
 *   the back arrow, and the profile menu's Logout. It never taps Invest More, a scheme's three-dot
 *   menu, Transact, Service Requests, Statement, a folio or sort list, the Holding Type filter, the
 *   search box, a notice's buttons or anything else.
 * - Only the signed-in person's holdings are read, and the sink saves them only for that person's
 *   own member. The capture showed no family or linked-PAN switch.
 * - The SoA and Demat lists are two parts of one read (sections), and every fund house in a list
 *   is a group (groupReaders). Any doubt refuses the whole read with MFCENTRAL_UNREADABLE: a value
 *   that is not units times NAV within the NAV's rounding, cards or schemes that do not add up to
 *   their totals, a count off, a scheme kind the tags and name do not agree on, a filter set.
 * - The pages show no ISIN or scheme code. A holding's ref is the list (s for SoA, d for Demat),
 *   the folio's last 4 digits, and a hash of the scheme's name as MF Central shows it. A scheme
 *   whose market value and units are both 0 (a folio emptied earlier) is not saved, so its position
 *   closes. A value of 0 beside units refuses the read.
 * - A fund house page must show one folio number. A fund house with several folios (a folio list
 *   in the box) refuses the read until kupraki's capture shows how MF Central draws it.
 * - A list (SoA or Demat) with no fund houses refuses the read. The real empty state was not
 *   captured, so a person with no units in one of the lists cannot read yet. A read does not close
 *   the positions of a list that has emptied.
 * - A fund house card showing 0 is still opened: its page is where the 0 is checked against units.
 * - MF Central shows every folio under the PAN, so a fund bought through Groww or Zerodha shows
 *   here too. kupraki adds only one of the logins for a fund, or it counts twice.
 */
import type { Action, CaptchaForm, CodeForm, DetailRow, Goal, GroupReader, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { allowedDiffPaise, parseAmount, parseDecimal } from '../demat';
import { isActionable } from '../dom';
import { kindLabel, rupeesToPaise } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingKind, HoldingRead, ReadTarget, View } from '../types';

/** The registry's entry: origins, login page and limits come from there. */
export const MFCENTRAL_ENTRY: ProviderEntry = (() => {
  const e = providerById('mf_central');
  if (!e) throw new Error('mf_central is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const MFCENTRAL_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'fund_equity', label: kindLabel('fund_equity'), valuePaise: NaN };

/** The two parts of a read, in the order they are read: the SoA list, then the Demat list. */
export const MFCENTRAL_SECTIONS = ['soa', 'demat'] as const;
export type MfcSection = (typeof MFCENTRAL_SECTIONS)[number];

// ---- names, refs and kinds -------------------------------------------------------

/** Text folded to capitals with single spaces. */
const fold = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase();

/** 13 hex digits of a 52-bit hash of the folded text: the same name gives the same key on every read. */
function hash13(s: string): string {
  let h1 = 0xdeadbeef ^ 0x6d2b79f5;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (1048575 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(13, '0');
}

/** The key of a fund house's card and page: `g` and a hash of its folded name. Value-free. */
export function groupRef(fundHouse: string): string {
  return `g${hash13(fold(fundHouse))}`;
}

/** A scheme's ref: the list (s or d), the folio's last 4 digits, and a hash of its folded name. */
export function schemeRef(section: MfcSection, folioLast4: string, name: string): string {
  return `${section === 'soa' ? 's' : 'd'}${folioLast4}-${hash13(fold(name))}`;
}

/** The last 4 digits of a folio as the folio list shows it: 4 to 20 digits and nothing else. */
export function folioLast4(raw: string): string | null {
  const s = raw.replace(/\s+/g, ' ').trim();
  return /^[0-9]{4,20}$/.test(s) ? s.slice(-4) : null;
}

/** Names that say a fund is not plainly equity or debt: gold, silver, hybrid, a fund of funds, a solution oriented scheme. */
const UNSURE_NAME = /GOLD|SILVER|HYBRID|BALANCED|ASSET ALLOCAT|MULTI ?ASSET|EQUITY SAVINGS|EQUITY (?:&|AND) DEBT|DEBT (?:&|AND) EQUITY|DYNAMIC ASSET|RETIREMENT|CHILDREN|PENSION|\bFOF\b|FUND OF FUNDS?\b/;
/** Words of a debt fund's name. An equity tag on such a name is a disagreement. */
const DEBT_NAME = /LIQUID|OVERNIGHT|MONEY MARKET|ULTRA SHORT|LOW DURATION|SHORT DURATION|SHORT TERM|MEDIUM DURATION|MEDIUM TO LONG|LONG DURATION|DYNAMIC BOND|CORPORATE BOND|BANKING (?:&|AND) PSU|CREDIT RISK|\bGILT|FLOATER|FLOATING RATE|TARGET MATURITY|\bSDL\b|G-?SEC|CONSTANT MATURITY|\bDEBT\b|\bBONDS?\b|\bINCOME\b|SAVINGS FUND|SEGREGATED|UNCLAIMED/;
/** The sub-type tags MF Central puts beside an equity scheme (as the RTA writes them). */
const EQUITY_SUBS = new Set(['EQUITY(G)', 'EQUITY(S)', 'EQUITY', 'EQUITY FUND', 'INDEX FUND', 'ELSS']);
/** The asset class tags of a debt, liquid or overnight scheme, and their sub-type tags. */
const DEBT_CLASSES = new Set(['DEBT', 'LIQUID', 'CASH']);
const DEBT_SUBS = new Set(['DEBT', 'BOND', 'ULTRA LIQUID', 'STP', 'LIQUID', 'CASH']);

/**
 * The kind a scheme is saved as, from its two tags (the asset class, then the sub-type, as the
 * RTA writes them) and its name, or null when they do not say the same thing:
 * - an arbitrage fund (sub-type "Arbitrage Fund" and the word in the name): fund_debt (kupraki)
 * - an equity tag with an equity sub-type: fund_equity, index and international funds included
 *   (the reader's pick, kupraki left it to the reader), unless the name says debt
 * - a debt, liquid or cash tag with a debt sub-type: fund_debt, unless the name says equity
 * - a name that says gold, silver, hybrid, a fund of funds or a solution oriented scheme: null
 * - any other tag: null
 */
export function mfcentralKind(assetClass: string, subType: string, name: string): HoldingKind | null {
  const a = fold(assetClass);
  const s = fold(subType).replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')');
  // "Income Distribution cum Capital Withdrawal" names a payout option, not an income (debt) fund.
  const n = fold(name).replace(/INCOME DISTRIBUTION[ -]+(?:CUM|AND|&)[ -]+CAPITAL WITHDRAWAL/g, 'IDCW');
  if (!/[A-Z]/.test(n) || UNSURE_NAME.test(n)) return null;
  if (s === 'ARBITRAGE FUND') return /ARBITRAGE/.test(n) && (a === 'EQUITY' || a === 'DEBT' || a === 'HYBRID') ? 'fund_debt' : null;
  if (/ARBITRAGE/.test(n)) return null;
  if (a === 'EQUITY' && EQUITY_SUBS.has(s)) return DEBT_NAME.test(n) ? null : 'fund_equity';
  if (DEBT_CLASSES.has(a) && DEBT_SUBS.has(s)) return /\bEQUITY|\bELSS\b|\bCAP\b|LARGE ?CAP|MID ?CAP|SMALL ?CAP|FLEXI ?CAP/.test(n) ? null : 'fund_debt';
  return null;
}

// ---- reading the pages -------------------------------------------------------------

/** The text an element shows, without its screen-reader-only parts. */
function text(el: Element | null | undefined): string {
  if (!el) return '';
  const copy = el.cloneNode(true) as Element;
  for (const sr of Array.from(copy.querySelectorAll('.sr-only'))) sr.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The text directly inside an element, its children left out (a banner heading beside its back arrow and logo). */
function ownText(el: Element): string {
  return Array.from(el.childNodes)
    .filter((n) => n.nodeType === 3)
    .map((n) => n.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** An amount as MF Central shows it: ₹ and Indian grouping with two decimals, or a bare ₹0. Paise, or NaN. */
function amountPaise(raw: string): number {
  if (raw === '\u20b90') return 0;
  if (!/^\u20b9[0-9,]+\.[0-9]{2}$/.test(raw)) return NaN;
  return rupeesToPaise(parseAmount(raw));
}

/**
 * The values of a block of label-and-value boxes (`h5` or `h6` then `p`), by label, or null when a
 * label repeats or a box is not one label and one value. Only the labels in `want` are kept.
 */
function infoBoxes(boxes: readonly Element[], want: readonly string[]): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const b of boxes) {
    const kids = Array.from(b.children);
    if (kids.length !== 2 || !/^H[56]$/.test(kids[0].tagName) || kids[1].tagName !== 'P') return null;
    const label = text(kids[0]);
    if (out.has(label)) return null;
    // The gain box carries its percent in a span: only the value boxes the reader wants are read whole.
    out.set(label, want.includes(label) ? text(kids[1]) : '');
  }
  return want.every((w) => out.has(w)) ? out : null;
}

const MARKET = 'Market Value';
const INVESTED = 'Invested Value';
const GAIN = 'Gain/Loss (Absolute)';

/** One fund house card on a portfolio list: its name and market value, as raw text. */
export interface MfcCard {
  name: string;
  value: string;
}

/** One scheme card on a fund house's page, as raw text. */
export interface MfcScheme {
  name: string;
  assetClass: string;
  subType: string;
  value: string;
  nav: string;
  units: string;
  /** "( As on Friday, December 05, 2026)" */
  asOn: string;
}

const ORIGIN = 'https://app.mfcentral.com';

/** Selectors, all from kupraki's capture (2026-12-19). One place to change when MF Central changes its markup. */
const SEL = {
  // Signed out: the sign-in intro, the form, and the security question.
  userId: 'input#textinput[name="userId"]',
  password: 'input#outlined-adornment-password[name="password"]',
  signIn: 'button#submit-id[type="submit"]',
  // Every signed-in page: the header's profile button and the main menu.
  profile: 'header button.profile-dropdown-btn',
  menuButton: 'header a.mobile-toggle',
  nav: 'div.db-content-left > nav[aria-label="Main Navigation"]',
  drawerOpen: 'div.db-content-left.active',
  navPortfolio: 'div.db-content-left > nav[aria-label="Main Navigation"] a[aria-label="Portfolio"][role="button"]',
  welcome: 'main div.db-welcome',
  // The portfolio page.
  portfolio: 'main div.portfolio-page',
  soaTab: 'div.portfolio-demat-tabs[role="tablist"] > button#portfolio-demat-tabs-tab-0',
  dematTab: 'div.portfolio-demat-tabs[role="tablist"] > button#portfolio-demat-tabs-tab-1',
  fundTabs: 'div.portfolio-details-main-tab[role="tablist"] > button[role="tab"]',
  listTotals: 'div.portfolio-page div.db-portfolio > div.db-portfolio-bottom > div.db-portfolio-info',
  amc: 'div.portfolio-page div.portfolio-details-amc',
  cardList: 'div.portfolio-page div.portfolio-details-amc > div.list-cards',
  cards: 'div.portfolio-page div.portfolio-details-amc > div.list-cards > a.list-cards-single-link',
  resultCount: 'div.portfolio-page div.portfolio-details-amc > div.portfolio-details-filter > div[role="status"]',
  holdingType: 'div.portfolio-page #holding-type-dropdown',
  // A fund house's page.
  schemesPage: 'main div.portfolio-schemes-page',
  back: 'div.portfolio-schemes-page > div.db-portfolio h3 > a.backbtn',
  groupHeading: 'div.portfolio-schemes-page > div.db-portfolio > div > h3',
  groupTotals: 'div.portfolio-schemes-page > div.db-portfolio > div > div.db-portfolio-bottom > div.db-portfolio-info',
  folio: 'div.portfolio-schemes-page div.portfolio-folio-drpdwn #folio-dropdown',
  schemes: 'div.portfolio-schemes-page div.list-cards.list-cards-fund > div.list-cards-single',
  // The profile menu, open.
  profileMenu: 'div.MuiPopover-root#profile-dropdown',
  logout: 'div.MuiPopover-root#profile-dropdown ul[role="menu"] > a[role="menuitem"]:nth-of-type(2)',
} as const;

/**
 * Sent with every action: the host refuses to act while one of these is drawn. A notice or any
 * transaction window is an MUI dialog, and every menu (a scheme's three dots, More options, a
 * select's list) an MUI popover, mounted only while shown. The profile menu is the one popover the
 * reader taps in, for Logout.
 */
const BLOCKERS: readonly string[] = ['[role="dialog"]', 'dialog[open]', '[aria-modal="true"]', 'div.MuiDialog-root', 'div.MuiDrawer-root', 'div.MuiPopover-root:not(#profile-dropdown)'];

/**
 * How long one wait for a part of a page lasts. The engine allows 25 rounds in one search for a
 * page (a list, or one fund house), so a part that never comes ends that search, and the step, in
 * about 4 minutes from when the search began, inside the 5-minute window (as hdfc.ts does).
 */
const WAIT_MS = 10_000;

const SECURITY_TEXT = /(reset|change|update) your (password|security)|password (has )?expired|unusual activity|suspicious|too many (attempts|incorrect)|account (is |has been )?(locked|blocked|suspended)|attempts left/i;

function pathOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.origin === ORIGIN ? u.pathname.replace(/\/+$/, '') || '/' : null;
  } catch {
    return null;
  }
}

// The routes the reader knows. Signed in: https://app.mfcentral.com/portal/home,
// https://app.mfcentral.com/portal/portfolio and /portal/<fund house>/<code>; any other /portal
// route stops the step. Signed out: https://app.mfcentral.com/investor/signin and the other
// /investor steps (pre_login).
const HOME = '/portal/home';
const PORTFOLIO = '/portal/portfolio';
const GROUP_ROUTE = /^\/portal\/[A-Za-z0-9._~%-]+\/[A-Za-z0-9]{1,8}$/;
const SIGNED_OUT = /^\/investor(?:\/[A-Za-z0-9._~%-]+)?$/;
const SIGNIN = '/investor/signin';

/** Signed in: one profile button in the header and the main menu. */
function isSignedIn(doc: Document): boolean {
  return doc.querySelectorAll(SEL.profile).length === 1 && doc.querySelectorAll(SEL.nav).length === 1;
}

/** A notice or other dialog in the page: MF Central mounts them only while shown. */
function dialogShown(doc: Document): boolean {
  return doc.querySelector('[role="dialog"], dialog[open], [aria-modal="true"], div.MuiDialog-root, div.MuiDrawer-root') !== null;
}

/** An open menu (a popover), the profile menu included. */
function menuShown(doc: Document): boolean {
  return doc.querySelector('div.MuiPopover-root, [role="menu"], [role="listbox"]') !== null;
}

/** The page's text as a person reads it: scripts, styles and templates left out. */
function shownText(doc: Document): string {
  const body = doc.body?.cloneNode(true) as HTMLElement | undefined;
  if (!body) return '';
  for (const el of Array.from(body.querySelectorAll('script, style, noscript, template'))) el.remove();
  return (body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

type Place = 'home' | 'list' | 'group';

/** Where a signed-in page is: the dashboard, a portfolio list, or a fund house's page. */
function placeOf(url: string, doc: Document): Place | null {
  const p = pathOf(url);
  if (p === HOME) return doc.querySelectorAll(SEL.portfolio).length === 0 && doc.querySelectorAll(SEL.schemesPage).length === 0 ? 'home' : null;
  if (p === PORTFOLIO) return doc.querySelectorAll(SEL.portfolio).length === 1 && doc.querySelectorAll(SEL.schemesPage).length === 0 ? 'list' : null;
  if (p !== null && GROUP_ROUTE.test(p)) return doc.querySelectorAll(SEL.schemesPage).length === 1 && doc.querySelectorAll(SEL.portfolio).length === 0 ? 'group' : null;
  return null;
}

function classifyView(url: string, doc: Document): View {
  const p = pathOf(url);
  if (p === null) return 'unknown';
  if (isSignedIn(doc)) {
    if (!p.startsWith('/portal/')) return 'unknown';
    const place = placeOf(url, doc);
    if (place === null) return 'unknown';
    // A notice on top (the three after login): the person closes it while signing in.
    if (dialogShown(doc)) return 'login';
    return place === 'home' ? 'home' : 'accounts';
  }
  if (SECURITY_TEXT.test(shownText(doc))) return 'security_prompt';
  return SIGNED_OUT.test(p) ? 'login' : 'unknown';
}

/** The one element for `selector` the reader may tap, or null: exactly one, drawn and enabled. */
function only(doc: Document, selector: string, want?: string): Element | null {
  const els = doc.querySelectorAll(selector);
  if (els.length !== 1 || !isActionable(els[0])) return null;
  return want === undefined || text(els[0]) === want ? els[0] : null;
}

/**
 * The menu button. MF Central marks it aria-hidden (the menu has its own Close for screen
 * readers), so it is checked as drawn and enabled only.
 */
function menuButton(doc: Document): Element | null {
  const els = doc.querySelectorAll(SEL.menuButton);
  if (els.length !== 1) return null;
  const el = els[0];
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return null;
  for (let n: Element | null = el; n; n = n.parentElement) {
    const style = (n.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase();
    if (n.hasAttribute('hidden') || n.hasAttribute('inert') || style.includes('display:none') || style.includes('visibility:hidden')) return null;
  }
  return el;
}

/** A tab that is the selected one. */
const selected = (el: Element) => el.classList.contains('active') && el.getAttribute('aria-selected') === 'true';

/** The "Fund House wise Details" tab, or null when it is not there exactly once. */
function fundHouseTab(doc: Document): Element | null {
  const hits = Array.from(doc.querySelectorAll(SEL.fundTabs)).filter((b) => text(b) === 'Fund House wise Details');
  return hits.length === 1 && /^portfolio-funds-tabs-tab-[0-9]$/.test(hits[0].id) ? hits[0] : null;
}

/** Which list the portfolio page shows, when its holding tabs read as captured. */
function listSection(doc: Document): MfcSection | null {
  const soa = doc.querySelectorAll(SEL.soaTab);
  const demat = doc.querySelectorAll(SEL.dematTab);
  if (soa.length !== 1 || demat.length !== 1 || text(soa[0]) !== 'SoA Holdings' || text(demat[0]) !== 'Demat Holdings') return null;
  if (selected(soa[0]) && !selected(demat[0])) return 'soa';
  if (selected(demat[0]) && !selected(soa[0])) return 'demat';
  return null;
}

/**
 * The fund house cards of a list page, or null when the page is not as captured: the Fund House
 * tab selected, Holding Type on All Holdings, every child of the list a card, each card a name and
 * its three value boxes, and the "N results found" count equal to the cards.
 */
export function cardsOf(doc: Document): MfcCard[] | null {
  const tab = fundHouseTab(doc);
  if (!tab || !selected(tab)) return null;
  const types = doc.querySelectorAll(SEL.holdingType);
  if (types.length !== 1 || text(types[0]) !== 'All Holdings') return null;
  const lists = doc.querySelectorAll(SEL.cardList);
  if (doc.querySelectorAll(SEL.amc).length !== 1 || lists.length !== 1) return null;
  const out: MfcCard[] = [];
  for (const a of Array.from(lists[0].children)) {
    if (!a.matches('a.list-cards-single-link[role="button"]')) return null;
    const card = Array.from(a.children);
    if (card.length !== 1 || !card[0].matches('div.list-cards-single')) return null;
    const top = card[0].querySelectorAll(':scope > div.list-cards-top > h3');
    const boxes = Array.from(card[0].querySelectorAll(':scope > div.list-cards-bottom > div.list-cards-bottom-info'));
    const info = infoBoxes(boxes, [MARKET]);
    if (top.length !== 1 || top[0].children.length !== 0 || boxes.length !== 3 || !info || !info.has(INVESTED) || !info.has(GAIN)) return null;
    out.push({ name: text(top[0]), value: info.get(MARKET) as string });
  }
  const count = doc.querySelectorAll(SEL.resultCount);
  const m = count.length === 1 ? /^([0-9]+) results? found$/.exec(text(count[0])) : null;
  return m && Number(m[1]) === out.length ? out : null;
}

/** The Market Value a totals block shows, or null. */
function totalOf(doc: Document, selector: string): string | null {
  const info = infoBoxes(Array.from(doc.querySelectorAll(selector)), [MARKET]);
  return info && info.size === 3 && info.has(INVESTED) && info.has(GAIN) ? (info.get(MARKET) as string) : null;
}

/**
 * The groups a list page shows, each with its market value in paise, or null on any doubt: a card
 * that does not read, two cards with one name, or cards that do not add up to the list's Market
 * Value (within a paisa per card). Never empty: a list with no cards is in doubt.
 */
export function listGroups(doc: Document): DetailRow[] | null {
  const cards = cardsOf(doc);
  const total = totalOf(doc, SEL.listTotals);
  if (!cards || cards.length === 0 || total === null) return null;
  const totalPaise = amountPaise(total);
  const rows: DetailRow[] = [];
  for (const c of cards) {
    const v = amountPaise(c.value);
    if (!/[A-Za-z]/.test(c.name) || !Number.isSafeInteger(v) || v < 0) return null;
    rows.push({ ref: groupRef(c.name), valuePaise: v });
  }
  if (new Set(rows.map((r) => r.ref)).size !== rows.length) return null;
  const sum = rows.reduce((t, r) => t + r.valuePaise, 0);
  return Number.isSafeInteger(totalPaise) && Math.abs(sum - totalPaise) <= rows.length ? rows : null;
}

/** A fund house's page: its name, folio, Market Value and scheme cards as raw text, or null when not as captured. */
export function groupPage(doc: Document): { name: string; folio: string; total: string; schemes: MfcScheme[]; investMore: number } | null {
  const heads = doc.querySelectorAll(SEL.groupHeading);
  const folios = doc.querySelectorAll(SEL.folio);
  const total = totalOf(doc, SEL.groupTotals);
  if (heads.length !== 1 || folios.length !== 1 || total === null || doc.querySelectorAll(SEL.back).length !== 1) return null;
  const schemes: MfcScheme[] = [];
  let investMore = 0;
  for (const card of Array.from(doc.querySelectorAll(SEL.schemes))) {
    const kids = Array.from(card.children);
    if (kids.length !== 4 || !kids[0].matches('div.list-cards-top') || !kids[1].matches('div.list-cards-tags') || !kids[2].matches('div.list-cards-bottom') || !kids[3].matches('div.list-cards-more-content')) return null;
    const h3 = kids[0].querySelectorAll(':scope > h3');
    if (h3.length !== 1 || h3[0].children.length !== 0) return null;
    // Invest More and the three dots sit beside the name on an SoA scheme, never on a Demat one.
    const right = kids[0].querySelectorAll(':scope > div.list-cards-top-right');
    if (kids[0].children.length !== 1 + right.length || right.length > 1) return null;
    if (right.length === 1) {
      if (right[0].querySelectorAll(':scope > a.invest-more').length !== 1 || right[0].querySelectorAll(':scope > button#invest-dots').length !== 1 || right[0].children.length !== 2) return null;
      investMore += 1;
    }
    const tags = Array.from(kids[1].children);
    if (tags.length !== 2 || tags.some((t) => t.tagName !== 'SPAN' || t.children.length !== 0)) return null;
    const values = infoBoxes(Array.from(kids[2].querySelectorAll(':scope > div.list-cards-bottom-info')), [MARKET]);
    const more = Array.from(kids[3].children);
    if (!values || values.size !== 3 || more.length !== 2 || !more[0].matches('div.list-cards-more') || !more[1].matches('div.list-cards-show-nav-balance-units')) return null;
    const asOn = more[0].querySelectorAll(':scope > p');
    const nav = infoBoxes(Array.from(more[1].querySelectorAll(':scope > div.list-cards-bottom-info')), ['NAV', 'Balance Units']);
    if (asOn.length !== 1 || !nav || nav.size !== 2) return null;
    schemes.push({
      name: text(h3[0]),
      assetClass: text(tags[0]),
      subType: text(tags[1]),
      value: values.get(MARKET) as string,
      nav: nav.get('NAV') as string,
      units: nav.get('Balance Units') as string,
      asOn: text(asOn[0]),
    });
  }
  return { name: ownText(heads[0]), folio: text(folios[0]), total, schemes, investMore };
}

/** "( As on Friday, December 05, 2026)": the NAV's date as MF Central writes it. */
const AS_ON = /^\( ?As on [A-Z][a-z]+, [A-Z][a-z]+ [0-9]{1,2}, [0-9]{4}\)$/;

/**
 * A fund house page's schemes as holdings, or null on any doubt: no schemes, a page of the other
 * list (Invest More on a Demat page, or missing on an SoA one), a folio that is not digits, a
 * scheme whose kind mfcentralKind cannot name, units or a NAV that do not read, a value that is
 * not units times NAV within the rounding the NAV's two decimals allow, two schemes with one name,
 * or schemes that do not add up to the page's Market Value (within a paisa per scheme). A scheme
 * whose value is 0 and whose units are 0 is left out: a folio emptied earlier shows on the page
 * until MF Central drops it. A value of 0 beside units refuses the page, so a missing valuation
 * never closes a position the person still holds.
 */
export function readGroupPage(doc: Document, section: MfcSection): HoldingRead[] | null {
  const g = groupPage(doc);
  if (!g || g.schemes.length === 0) return null;
  if (g.investMore !== (section === 'soa' ? g.schemes.length : 0)) return null;
  const last4 = folioLast4(g.folio);
  const totalPaise = amountPaise(g.total);
  if (!last4 || !Number.isSafeInteger(totalPaise)) return null;
  const out: HoldingRead[] = [];
  const refs = new Set<string>();
  let sum = 0;
  for (const s of g.schemes) {
    const value = amountPaise(s.value);
    if (!Number.isSafeInteger(value) || value < 0 || !/[A-Za-z]/.test(s.name)) return null;
    const units = parseDecimal(s.units);
    if (value === 0) {
      // Left out only when it holds no units either: a ₹0 value beside units is a missing valuation.
      if (!units || units.value !== 0) return null;
      continue;
    }
    const ref = schemeRef(section, last4, s.name);
    if (refs.has(ref)) return null;
    refs.add(ref);
    const kind = mfcentralKind(s.assetClass, s.subType, s.name);
    const nav = /^\u20b9[0-9,]+\.[0-9]{2,4}$/.test(s.nav) ? parseDecimal(s.nav) : null;
    if (!kind || !AS_ON.test(s.asOn) || !units || units.value <= 0 || !nav || nav.value <= 0) return null;
    if (Math.abs(value - units.value * nav.value * 100) > allowedDiffPaise(units, nav)) return null;
    sum += value;
    out.push({ ref, kind, label: kindLabel(kind), valuePaise: value, units: units.value, priceMicros: Math.round(nav.value * 1e6) });
  }
  return Math.abs(sum - totalPaise) <= Math.max(1, out.length) ? out : null;
}

// ---- moving between the pages ---------------------------------------------------

const sectionOf = (t: ReadTarget): MfcSection | null => (t.section === 'soa' || t.section === 'demat' ? t.section : null);

const BLOCKED: Stage = { type: 'blocked', reason: 'unknown_page' };

/** The click that opens the card of group `ref`, when exactly one card has that key. */
function openGroup(doc: Document, ref: string): Action | Stage {
  const cards = cardsOf(doc);
  if (!cards) return BLOCKED;
  const at = cards.map((c, i) => (groupRef(c.name) === ref ? i : -1)).filter((i) => i >= 0);
  if (at.length !== 1) return BLOCKED;
  const selector = `${SEL.cards}:nth-of-type(${at[0] + 1})`;
  return only(doc, selector) ? ({ type: 'click', selector: selector, label: 'Open a fund house' } as Action) : BLOCKED;
}

/** The next step towards `target` (a list, or one group of it) from a signed-in page. */
function towards(target: ReadTarget, url: string, doc: Document): Action | Stage {
  const section = sectionOf(target);
  const place = placeOf(url, doc);
  if (!section || !place) return BLOCKED;
  if (place === 'home') {
    if (doc.querySelector(SEL.drawerOpen)) return only(doc, SEL.navPortfolio, 'Portfolio') ? ({ type: 'click', selector: SEL.navPortfolio, label: 'Portfolio' } as Action) : BLOCKED;
    return menuButton(doc) ? ({ type: 'click', selector: SEL.menuButton, label: 'Open the menu' } as Action) : BLOCKED;
  }
  if (place === 'group') {
    // Whose page this is comes from the heading alone, so an unreadable page of the wanted fund
    // house is read (and refused) at once, never left and reopened.
    const heads = doc.querySelectorAll(SEL.groupHeading);
    if (heads.length === 0) return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.groupHeading }, timeoutMs: WAIT_MS, label: 'the fund house' };
    const name = heads.length === 1 ? ownText(heads[0]) : '';
    if (!name) return BLOCKED;
    if (target.group !== undefined && groupRef(name) === target.group) {
      if (doc.querySelectorAll(SEL.schemes).length === 0) return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.schemes }, timeoutMs: WAIT_MS, label: 'the schemes' };
      return { type: 'ready' };
    }
    // Another fund house, or the list itself is wanted: back to the portfolio.
    return only(doc, SEL.back) ? ({ type: 'click', selector: SEL.back, label: 'Back to the portfolio' } as Action) : BLOCKED;
  }
  // The portfolio page: the list's tab, then its Fund House tab, then the cards.
  const shown = listSection(doc);
  if (shown === null) return BLOCKED;
  if (shown !== section) {
    return section === 'soa'
      ? only(doc, SEL.soaTab, 'SoA Holdings') ? ({ type: 'click', selector: SEL.soaTab, label: 'SoA holdings' } as Action) : BLOCKED
      : only(doc, SEL.dematTab, 'Demat Holdings') ? ({ type: 'click', selector: SEL.dematTab, label: 'Demat holdings' } as Action) : BLOCKED;
  }
  const tab = fundHouseTab(doc);
  if (!tab) return BLOCKED;
  if (!selected(tab)) return only(doc, `#${tab.id}`) ? ({ type: 'click', selector: `#${tab.id}`, label: 'Fund house details' } as Action) : BLOCKED;
  const cards = doc.querySelectorAll(SEL.cards).length;
  if (cards === 0) {
    // "0 results found": nothing will come, so the list is read now (and refused). Else the cards are loading.
    const count = doc.querySelectorAll(SEL.resultCount);
    if (count.length === 1 && text(count[0]) === '0 results found') return { type: 'ready' };
    return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.cards }, timeoutMs: WAIT_MS, label: 'the fund houses' };
  }
  return target.group === undefined ? { type: 'ready' } : openGroup(doc, target.group);
}

/** A list page's groups, for the list `target` names (the page must show that list). */
const GROUPS: GroupReader = {
  list(page: ParsedPage, target: ReadTarget): DetailRow[] | null {
    if (target.kind !== 'holdings' || classifyView(page.url, page.doc) !== 'accounts' || menuShown(page.doc)) return null;
    const section = sectionOf(target);
    if (!section || placeOf(page.url, page.doc) !== 'list' || listSection(page.doc) !== section) return null;
    return listGroups(page.doc);
  },
};

export const mfcentralAdapter: ProviderAdapter = {
  provider: MFCENTRAL_ENTRY.id,
  pathWords: ['investor', 'signin', 'portal', 'home', 'portfolio'],
  actionLabels: [
    'Open the menu',
    'Portfolio',
    'SoA holdings',
    'Demat holdings',
    'Fund house details',
    'Open a fund house',
    'Back to the portfolio',
    'the fund houses',
    'the fund house',
    'the schemes',
    'the dashboard',
    'Open the profile menu',
    'Log out',
  ],
  displayName: MFCENTRAL_ENTRY.displayName,
  targets: ['holdings'],
  sections: { holdings: MFCENTRAL_SECTIONS },
  groupReaders: { holdings: GROUPS },
  origins: MFCENTRAL_ENTRY.origins,
  loginUrl: MFCENTRAL_ENTRY.loginUrl as string,
  maintenancePages: MFCENTRAL_ENTRY.maintenancePages,
  layouts: ['mobile'],
  views: ['login', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: MFCENTRAL_ENTRY.maxLoginMode,
  handsOverAfterFill: true,
  maxCaptchaAttempts: MFCENTRAL_ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: MFCENTRAL_ENTRY.loginAttemptLimit,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    return { view: classifyView(page.url, page.doc), layout: 'mobile' };
  },

  urlState(url: string): UrlState {
    const p = pathOf(url);
    if (p === null) return 'unknown';
    if (p === HOME || p === PORTFOLIO || GROUP_ROUTE.test(p)) return 'post_login';
    if (SIGNED_OUT.test(p)) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    const doc = page.doc;
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return BLOCKED;
      case 'login':
        // Signed in with a notice up: the person closes it while signing in. During a read it stops
        // the step. On a sign-in page, during a read, the session ended.
        if (isSignedIn(doc) && goal.kind !== 'login') return BLOCKED;
        return { type: 'needs_user', kind: 'login' };
    }
    // A notice or menu shown stops the step. (A menu closing in place changes no view, so a login
    // could not wait it out.)
    if (menuShown(doc)) return BLOCKED;
    if (goal.kind === 'login') {
      // The dashboard draws its welcome banner once its data is there.
      if (placeOf(page.url, doc) === 'home' && doc.querySelectorAll(SEL.welcome).length !== 1) {
        return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.welcome }, timeoutMs: WAIT_MS, label: 'the dashboard' };
      }
      return { type: 'ready' };
    }
    return towards(goal.target, page.url, doc);
  },

  // The profile button, then its Logout, on any signed-in page with nothing else shown. MF Central asks no confirmation.
  logout(page: ParsedPage, c: Classification): Action | null {
    const doc = page.doc;
    if ((c.view !== 'home' && c.view !== 'accounts') || dialogShown(doc)) return null;
    if (doc.querySelectorAll(SEL.profileMenu).length === 1) {
      if (doc.querySelectorAll('div.MuiPopover-root').length !== 1) return null;
      return only(doc, SEL.logout, 'Logout') ? ({ type: 'click', selector: SEL.logout, label: 'Log out' } as Action) : null;
    }
    if (menuShown(doc)) return null;
    return only(doc, SEL.profile) ? ({ type: 'click', selector: SEL.profile, label: 'Open the profile menu' } as Action) : null;
  },

  // The reader never loads a URL of its own on a signed-in page: every page comes from a tap.
  recoverUrl(): string | null {
    return null;
  },

  // In autofill the engine types the PAN and password here once; the reCAPTCHA and Sign In are the person's.
  // Only on the sign-in route: the other /investor steps are signed out too, but none was captured.
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login' || pathOf(page.url) !== SIGNIN) return null;
    const doc = page.doc;
    return doc.querySelector(SEL.userId) && doc.querySelector(SEL.password) ? { username: SEL.userId, password: SEL.password, submit: SEL.signIn } : null;
  },

  // The security answer and the CAPTCHA are typed and ticked by the person on MF Central's pages.
  otpForm(): CodeForm | null {
    return null;
  },

  captchaForm(): CaptchaForm | null {
    return null;
  },

  /**
   * The holdings of the fund house page showing. With a group, the page must be that group's;
   * without one (a saved page checked on its own), the fund house the page shows is read. The
   * list's section says whether Invest More must show (SoA) or not (Demat); without one, it is
   * told from the page.
   */
  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    const doc = page.doc;
    if (classifyView(page.url, doc) !== 'accounts' || menuShown(doc) || placeOf(page.url, doc) !== 'group') return [MFCENTRAL_UNREADABLE];
    const g = groupPage(doc);
    if (!g || !g.name || (target.group !== undefined && groupRef(g.name) !== target.group)) return [MFCENTRAL_UNREADABLE];
    const section = target.section === undefined ? (g.investMore > 0 ? 'soa' : 'demat') : sectionOf(target);
    if (!section) return [MFCENTRAL_UNREADABLE];
    return readGroupPage(doc, section) ?? [MFCENTRAL_UNREADABLE];
  },
};

export { SEL as MFCENTRAL_SEL, BLOCKERS as MFCENTRAL_BLOCKERS };
