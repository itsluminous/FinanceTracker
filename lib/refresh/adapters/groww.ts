/**
 * Groww (groww.in) on its phone site: stocks and ETFs in Groww's demat, and mutual funds.
 *
 * Everything specific to Groww lives in this file and in __fixtures__/groww. The saved pages in
 * __fixtures__/groww are hand-written (make-synthetic.py) in the shape Groww served on 2026-12-18 to
 * the Android WebView's own user agent (kupraki's capture, which stays outside the repository). No
 * real page goes into git, not even a scrubbed one (kupraki, 2026-12-17). The real pages are
 * checked only by groww-capture.local.test.ts on kupraki's machine, from GROWW_CAPTURE_DIR.
 *
 *   / ("Log in/Sign up") --> /login ("Use other email ID", the email, then a password, all on the
 *   same route) --> /login/device-register (an OTP) --> /login/enter (the Groww PIN) -->
 *   /stocks/user/explore. Then the Dashboard tab (/stocks/user/investments: the stocks table) and
 *   the bottom bar's Mutual Funds (/mutual-funds/user/dashboard: the funds list).
 *
 * Groww is one Next.js app: every page after login is a route change, and the holdings arrive by
 * XHR from groww.in. The user agent picks the site, not the width, so there is one layout.
 *
 * Rules kept here, not in the engine:
 * - Every login mode (registry maxLoginMode auto). The vault holds the email (username), the login
 *   password (login_password) and the Groww PIN (password, as before). The sign-in is four steps:
 *   the email and NEXT, the password and SUBMIT, an OTP, then the PIN. The OTP and the PIN go on
 *   Groww's own keypad (div keys numpad98Id0 to numpad98Id9, and a done key), never in a field.
 *   - auto: the app taps "Log in/Sign up" and "Use other email ID", types the email and taps NEXT,
 *     types the password and taps SUBMIT, asks the OTP in the app and taps it on the keypad, then
 *     taps the PIN on the keypad (the host maps the saved PIN to keys, the engine never sees it) and
 *     the done key. A sign-in step shown again after its button is taken as a refusal, and a page
 *     the reader does not know stops the login, so nothing is tapped twice.
 *   - autofill: the app types the email, the password and the PIN on their steps and taps nothing;
 *     the person taps Groww's buttons and types the OTP (waitsOnLoginSteps).
 *   - user_types: the person does every step.
 * - Groww is a trading and investing site. The reader taps only the Dashboard tab, the bottom bar's
 *   Stocks and Mutual Funds, and the two column switches (they only change which number each row
 *   shows). It never taps a row (a fund's row opens a sheet with Redeem and Invest more), Sort, All
 *   orders, the SIPs card, the avatar, search or anything else. A shown sheet, popup or dialog
 *   stops the step (BLOCKERS, and the same check here).
 * - Groww's phone site has no Log out once signed in (only on the OTP and PIN steps). The reader
 *   does not log out: the app deletes the session's cookies and storage after the run, and Groww
 *   ends its own session later (kupraki's answer, 2026-12-18).
 * - Only the signed-in person's holdings are read, and the sink saves them only for that person's
 *   own member. Groww shows one account per login and no family switch.
 * - The stocks table and the funds list are read as two parts of one read (sections), so the sink,
 *   which closes a position a read no longer shows (saveMyHoldings), only compares whole reads. Any
 *   part in doubt refuses the whole read with GROWW_UNREADABLE, and a part is never read as empty
 *   (the capture has no empty state to recognise).
 * - Groww's lists show no ISIN, no code and no category. A holding's ref is a hash of its name as
 *   Groww shows it, and its kind is told from words in the name (growwStockKind, growwFundKind).
 *   A name that does not say clearly what it is refuses the read.
 * - US stocks, bonds, deposits and gold have no page on this site, so none of them is read.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable } from '../dom';
import { parseAmount, parseDecimal } from '../demat';
import { kindLabel, rupeesToPaise } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingKind, HoldingRead, ReadTarget, View } from '../types';

/** The registry's entry: origins, login page and limits come from there. */
export const GROWW_ENTRY: ProviderEntry = (() => {
  const e = providerById('groww');
  if (!e) throw new Error('groww is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const GROWW_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'demat_share', label: kindLabel('demat_share'), valuePaise: NaN };

/** The two parts of a read, in the order they are read. */
export const GROWW_SECTIONS = ['stocks', 'funds'] as const;
export type GrowwSection = (typeof GROWW_SECTIONS)[number];

// ---- kinds ---------------------------------------------------------------------

/** Words in a stock row's name, as Groww shows it, folded to capitals with single spaces. */
const fold = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase();

/** An exchange traded fund: ETF or BEES in a word, IETF, or SBI's SETF at the start of a symbol. */
const ETF = /ETF\b|BEES\b|^SETF|\bEXCHANGE TRADED\b/;
/** Words of an Indian equity index (kupraki: equity index ETFs count as equity mutual funds). */
const EQUITY_INDEX = /NIFTY|NIF50|NIFBK|SENSEX|\bBSE\b|JUNIOR|NEXT ?50|MIDCAP|MID ?150|SMALLCAP|SMALL ?250|\bBANK|PSU|CPSE|PHARMA|INFRA|MOMENTUM|ALPHA|LOW ?VOL|QUALITY|VALUE|\bIT\b|CONSUMPTION|HEALTHCARE/;
/** Words of an ETF that is not equity: debt, liquid, outside India. Gold and silver are told apart first. */
const ETF_NOT_EQUITY = /LIQUID|GILT|BOND|BHARAT BOND|\bSDL\b|G-?SEC|DEBT|MONEY MARKET|OVERNIGHT|NASDAQ|\bMON ?100|FANG|HANG ?SENG|HNGSNG|\bNYSE\b|S&P|SP500|\bUS\b|GLOBAL|INTERNATIONAL|CHINA|JAPAN|TAIWAN/;
/** Words of a listed security that is not a plain share: a REIT, an InvIT, a bond, a gold bond, a government security, a right. */
const NOT_A_SHARE = /\bREIT\b|\bINVIT\b|\bTRUST\b|\bBONDS?\b|\bNCD\b|DEBENTURE|PARTLY PAID|\bRIGHTS?\b|\bWARRANTS?\b|\bPREF(ERENCE)?\b|\bFUND\b|\bSGB|SOVEREIGN|\bT-?BILL|\bGOI\b|%|\bGS\b|\bSDL\b|G-?SEC|\bGILT\b/;
/** Words of an index, a liquid scheme or a market outside India in a name that does not say ETF: a fund's symbol, never a share. */
const FUND_SYMBOL = /LIQUID|NIFTY|SENSEX|NASDAQ|FANG|HANG ?SENG|\bMON ?100\b|\bBEES/;

/**
 * The kind a stock row is saved as, from its name only, or null when the name does not say,
 * which refuses the read:
 * - an ETF that names gold (and not silver): gold_etf; one that names silver: silver_etf
 *   (saved with gold, the reader's pick when kupraki left it open)
 * - an ETF that names an Indian equity index and nothing else: fund_equity (kupraki's answer)
 * - any other ETF: null
 * - a sovereign gold bond, a REIT, an InvIT, a bond, a government security, a debenture, a right,
 *   a fund, or a name with an index or liquid word but no ETF word (a symbol): null
 * - anything else: a listed share (demat_share), gold or silver in its name included (a jeweller)
 */
export function growwStockKind(name: string): HoldingKind | null {
  const n = fold(name);
  if (!/[A-Z]/.test(n)) return null;
  if (ETF.test(n)) {
    const silver = /SILVER|SILV/.test(n);
    const gold = /GOLD/.test(n);
    if (silver && !gold) return 'silver_etf';
    if (gold && !silver) return 'gold_etf';
    if (silver || gold) return null;
    return EQUITY_INDEX.test(n) && !ETF_NOT_EQUITY.test(n) ? 'fund_equity' : null;
  }
  return NOT_A_SHARE.test(n) || FUND_SYMBOL.test(n) ? null : 'demat_share';
}

/**
 * A fund's name that says it is not plainly equity, debt or gold: hybrid, outside India, silver, a fund of funds.
 * The S&P 500 is left out: kupraki saves a US S&P 500 index fund as equity (2026-12-26 22:07).
 */
const FUND_UNSURE = /HYBRID|BALANCED|ASSET ALLOCATION|MULTI ?ASSET|EQUITY SAVINGS|EQUITY (?:&|AND) DEBT|RETIREMENT|CHILDREN|PENSION|SILVER|NASDAQ|\bUS\b|U\.S\.|GLOBAL|INTERNATIONAL|WORLD|OVERSEAS|OFF-?SHORE|EMERGING MARKETS|CHINA|JAPAN|TAIWAN|EUROPE|ASIA|ASEAN|MSCI|EAFE|S&P(?! 500\b)|MINING|CRISIL|\bIBX\b|\bAAA\b/;
/** A fund of funds: unsure, except one over gold. */
const FOF = /\bFOF\b|FUND OF FUNDS?\b/;
/** Words of a debt fund. Arbitrage funds are saved as debt (the reader's pick when kupraki left it open). */
const FUND_DEBT_ANYWAY = /ARBITRAGE|BANKING (?:&|AND) PSU/;
const FUND_DEBT = /ARBITRAGE|LIQUID|OVERNIGHT|MONEY MARKET|ULTRA SHORT|LOW DURATION|SHORT DURATION|SHORT TERM|MEDIUM DURATION|MEDIUM TO LONG|LONG DURATION|DYNAMIC BOND|CORPORATE BOND|BANKING (?:&|AND) PSU|CREDIT RISK|\bGILT|FLOATER|FLOATING RATE|TARGET MATURITY|\bSDL\b|G-?SEC|CONSTANT MATURITY|\bDEBT\b|\bBOND\b|\bINCOME\b|SAVINGS FUND/;
/** Words of an equity fund: a market cap, a style, a theme, ELSS, an Indian equity index. Commodities funds
 * buy Indian commodity company shares and are equity (kupraki, 2026-12-26 22:07). */
const FUND_EQUITY = /\bEQUITY|\bEQUITIES|\bCAP\b|LARGE ?CAP|MID ?CAP|SMALL ?CAP|FLEXI ?CAP|MULTI ?CAP|BLUECHIP|BLUE CHIP|\bELSS\b|TAX SAVER|TAX SAVING|FOCUSED|\bVALUE\b|CONTRA|DIVIDEND YIELD|OPPORTUNIT|\bTOP \d+|NIFTY|SENSEX|\bINDEX\b|THEMATIC|SECTORAL|INFRASTRUCTURE|PHARMA|HEALTHCARE|TECHNOLOGY|DIGITAL|CONSUMPTION|MANUFACTURING|BANKING|FINANCIAL SERVICES|MOMENTUM|QUALITY|INNOVATION|BUSINESS CYCLE|SPECIAL SITUATIONS|\bMNC\b|\bESG\b|TRANSPORTATION|ENERGY|\bPSU\b|LOGISTICS|\bFMCG\b|DEFEN[CS]E|BUILD INDIA|COMMODIT/;

/**
 * The kind a fund row is saved as, from its name only (Groww's list shows no category), or null:
 * - a name that says hybrid, outside India (but the S&P 500), silver or a bond index: null; a commodities fund is equity
 * - gold (a gold fund, or a fund of funds over gold): fund_gold
 * - any other fund of funds: null
 * - arbitrage and Banking & PSU: fund_debt (kupraki's answer for arbitrage)
 * - debt words only: fund_debt; equity words only: fund_equity
 * - both, or neither: null ("Equity Income", "Equity & Debt")
 */
export function growwFundKind(name: string): HoldingKind | null {
  const n = fold(name);
  if (!/[A-Z]/.test(n) || FUND_UNSURE.test(n)) return null;
  if (/GOLD/.test(n)) return 'fund_gold';
  if (FOF.test(n)) return null;
  if (FUND_DEBT_ANYWAY.test(n)) return 'fund_debt';
  const debt = FUND_DEBT.test(n);
  const equity = FUND_EQUITY.test(n);
  return debt === equity ? null : debt ? 'fund_debt' : 'fund_equity';
}

/**
 * A short value-free ref from a holding's name: `s-` (a stock row) or `f-` (a fund) and 14 hex
 * digits of a 53-bit hash of the folded name, so the same name gives the same ref on every read.
 */
export function nameRef(section: GrowwSection, name: string): string {
  const s = fold(name);
  let h1 = 0xdeadbeef ^ 0x9e3779b9;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${section === 'stocks' ? 's' : 'f'}-${n.toString(16).padStart(14, '0')}`;
}

/**
 * Whether text holds an email address other than the capture's placeholder aaaa@aaaa.aaa. For the
 * local capture test only: Groww logs in with an email or a phone, and the shared scrub checks
 * catch digits but not an address. The text is read as a page shows it too: tags are dropped and
 * encoded @ signs decoded, so an address split by markup or written as &#64; or %40 is found. A
 * masked address (zz****@example.com) counts, and an image name such as icon@2x.png does not.
 */
export function holdsEmail(text: string): boolean {
  const placeholder = /aaaa@aaaa\.aaa/gi;
  const shown = text.replace(placeholder, ' ').replace(/<[^>]*>/g, '').replace(/&#0*64;|&#x0*40;|&commat;|%40/gi, '@').replace(placeholder, ' ');
  for (const t of [text, shown]) {
    for (const m of t.matchAll(/(?<![A-Za-z0-9._%+*-])[A-Za-z0-9._%+*-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g)) {
      const a = m[0].toLowerCase();
      if (a !== 'aaaa@aaaa.aaa' && !/@[0-9]+(?:\.[0-9]+)*x?\.(?:png|jpe?g|webp|svg|gif|avif)$/.test(a)) return true;
    }
  }
  return false;
}

// ---- reading the two lists -----------------------------------------------------

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The column a list shows when it is read: each row's current value, then its invested amount. */
export const CURRENT_COLUMN = 'Current (Invested)';
/** The other columns a switch cycles through. Any other label is a change the reader does not know. */
const STOCK_COLUMNS = new Set([CURRENT_COLUMN, 'Returns (%)', 'Market price (1D %)']);
const FUND_COLUMNS = new Set([CURRENT_COLUMN, 'Day Change (%)', 'XIRR (%)', 'Returns (%)']);

/** One row as the page shows it: raw text, already trimmed. */
export interface GrowwRow {
  name: string;
  units?: string;
  value: string;
}

/** "(N)" with N the number of rows. */
const countIs = (raw: string, n: number) => raw === `(${n})`;

/** A total in whole rupees as Groww shows it (₹0,00,000), as paise, or NaN. */
function wholeRupeesPaise(raw: string): number {
  if (!/^\u20b9[0-9,]+$/.test(raw)) return NaN;
  return rupeesToPaise(parseAmount(raw));
}

/**
 * The rows sum to the total within the rounding the page leaves: the total is in whole rupees,
 * so up to one rupee off, plus up to one rupee for each row a page shows in whole rupees (whether
 * Groww rounds or cuts the paise is not known).
 */
function sumAgrees(rowsPaise: readonly number[], totalPaise: number, wholeRupeeRows: boolean): boolean {
  if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) return false;
  const sum = rowsPaise.reduce((a, b) => a + b, 0);
  const slack = 99 + (wholeRupeeRows ? 99 * rowsPaise.length : 0);
  return Math.abs(sum - totalPaise) <= slack;
}

/**
 * The value shown next to the one label `label` in a totals block (the label's next element), or
 * null when the block is not there once or the label is not there exactly once.
 */
function totalOf(doc: Document, selector: string, label: string): string | null {
  const blocks = doc.querySelectorAll(selector);
  if (blocks.length !== 1) return null;
  const hit = Array.from(blocks[0].querySelectorAll('div')).filter((d) => d.children.length === 0 && text(d) === label);
  return hit.length === 1 && hit[0].nextElementSibling ? text(hit[0].nextElementSibling) : null;
}

/**
 * The stocks table as raw rows, the heading's count and the Current total, or null when the page
 * is not as captured: one table whose header is Sort and the Current (Invested) column, rows of
 * two cells each, a name cell that holds only the name and its "N shares" line (a T1 or pledged
 * pill would be something more), and a value cell of the value and the invested amount.
 */
export function stockRows(doc: Document): { rows: GrowwRow[]; count: string; total: string } | null {
  const tables = doc.querySelectorAll(SEL.stockTable);
  if (tables.length !== 1) return null;
  const table = tables[0];
  const heads = Array.from(table.querySelectorAll(':scope > thead > tr > th'));
  if (heads.length !== 2 || text(heads[0]) !== 'Sort' || text(heads[1]) !== CURRENT_COLUMN) return null;
  const rows: GrowwRow[] = [];
  for (const tr of Array.from(table.querySelectorAll(':scope > tbody > tr'))) {
    const tds = Array.from(tr.children);
    if (tds.length !== 2 || tds.some((td) => td.tagName !== 'TD')) return null;
    const head = Array.from(tds[0].children);
    if (head.length !== 2 || !head[0].matches('div.bodyBase') || head[0].children.length !== 0 || !head[1].matches('div.stk12HoldingRowHead')) return null;
    const qty = head[1].querySelectorAll(':scope > span.totalQty');
    if (qty.length !== 1 || head[1].children.length !== 1 || text(head[1]) !== `${text(qty[0])} shares`) return null;
    const cell = Array.from(tds[1].children);
    if (cell.length !== 1 || cell[0].tagName !== 'DIV') return null;
    const parts = Array.from(cell[0].children);
    if (parts.length !== 2 || !parts[0].matches('span.bodyBaseHeavy') || !/^\(\u20b9[0-9,.]+\)$/.test(text(parts[1]))) return null;
    rows.push({ name: text(head[0]), units: text(qty[0]), value: text(parts[0]) });
  }
  const count = doc.querySelectorAll(SEL.stockCount);
  const total = totalOf(doc, SEL.stockTotals, 'Current');
  if (count.length !== 1 || total === null) return null;
  return { rows, count: text(count[0]), total };
}

/** The one pill a fund row may carry: SIP, on a fund with a running SIP. Any other pill refuses the read. */
const FUND_PILLS = new Set(['SIP']);

/**
 * The funds list as raw rows, the heading's count and the Current total, or null when the page is
 * not as captured: the column switch at Current (Invested), and rows whose name side holds the
 * name and at most one known pill, and whose value side holds the current value and the invested
 * amount, both in whole rupees. The name side's id is a form of the name too, but not always the
 * same text in the capture, so the shown name is the one read.
 */
export function fundRows(doc: Document): { rows: GrowwRow[]; count: string; total: string } | null {
  const switches = doc.querySelectorAll(SEL.fundSwitch);
  if (switches.length !== 1 || text(switches[0]) !== CURRENT_COLUMN) return null;
  const rows: GrowwRow[] = [];
  for (const box of Array.from(doc.querySelectorAll(SEL.fundRow))) {
    const sides = Array.from(box.children).filter((c) => c.tagName === 'DIV');
    if (sides.length !== 2 || sides[1].id !== 'schemeCell') return null;
    const inner = Array.from(sides[0].children).filter((c) => c.tagName === 'DIV');
    if (inner.length !== 1) return null;
    const parts = Array.from(inner[0].children);
    if (parts.length !== 2 || !parts[0].matches('div.sc11NameTruncate') || parts[0].children.length !== 0 || !parts[1].matches('div.valign-wrapper')) return null;
    const name = text(parts[0]);
    const pills = Array.from(parts[1].children);
    if (pills.length > 1 || (pills.length === 1 && !FUND_PILLS.has(text(pills[0]))) || (pills.length === 0 && text(parts[1]) !== '')) return null;
    const values = Array.from(sides[1].children).filter((c) => c.tagName === 'DIV');
    if (values.length !== 2 || !/^\u20b9[0-9,]+$/.test(text(values[1]))) return null;
    rows.push({ name, value: text(values[0]) });
  }
  const count = doc.querySelectorAll(SEL.fundCount);
  const total = totalOf(doc, SEL.fundTotals, 'Current');
  if (count.length !== 1 || total === null) return null;
  return { rows, count: text(count[0]), total };
}

/**
 * Every stock row as holdings, or null on any doubt: a name whose kind growwStockKind cannot name,
 * units that are not a whole number above 0, a value that does not read or is 0, two rows with one
 * name, a count off, or rows that do not add up to the Current total.
 */
export function readStocks(doc: Document): HoldingRead[] | null {
  const t = stockRows(doc);
  if (!t || t.rows.length === 0 || !countIs(t.count, t.rows.length)) return null;
  const out: HoldingRead[] = [];
  const refs = new Set<string>();
  for (const r of t.rows) {
    const kind = growwStockKind(r.name);
    const units = parseDecimal(r.units ?? '');
    const value = /^\u20b9[0-9,]+\.[0-9]{2}$/.test(r.value) ? rupeesToPaise(parseAmount(r.value)) : NaN;
    if (!kind || !units || units.decimals !== 0 || units.value <= 0 || !Number.isSafeInteger(value) || value <= 0) return null;
    const ref = nameRef('stocks', r.name);
    if (refs.has(ref)) return null;
    refs.add(ref);
    out.push({ ref, kind, label: kindLabel(kind), valuePaise: value, units: units.value });
  }
  return sumAgrees(out.map((h) => h.valuePaise), wholeRupeesPaise(t.total), false) ? out : null;
}

/** Every fund row as holdings (value only: the list shows no units or NAV), or null on any doubt, as readStocks. */
export function readFunds(doc: Document): HoldingRead[] | null {
  const t = fundRows(doc);
  if (!t || t.rows.length === 0 || !countIs(t.count, t.rows.length)) return null;
  const out: HoldingRead[] = [];
  const refs = new Set<string>();
  for (const r of t.rows) {
    const kind = growwFundKind(r.name);
    const value = wholeRupeesPaise(r.value);
    if (!kind || !Number.isSafeInteger(value) || value <= 0) return null;
    const ref = nameRef('funds', r.name);
    if (refs.has(ref)) return null;
    refs.add(ref);
    out.push({ ref, kind, label: kindLabel(kind), valuePaise: value });
  }
  return sumAgrees(out.map((h) => h.valuePaise), wholeRupeesPaise(t.total), true) ? out : null;
}

// ---- the pages -------------------------------------------------------------------

const ORIGIN = 'https://groww.in';

/** Selectors, all from kupraki's capture (2026-12-18). One place to change when Groww changes its markup. */
const SEL = {
  // Signed out: the landing page's button, and the sign-in steps. Every sign-in button is a
  // button.mint-btn-default, told apart by its label (one per page, as captured).
  loginButton: 'button.mint-btn-default',
  email: 'input#login_email1',
  password: 'input#login_password1[type="password"]',
  otp: 'div.dro346OtpComponent',
  // "Resend OTP" on the device registration page (seen live 2026-12-26: a div in its own row, under the keypad).
  otpResend: 'div.dro346InputGap > div.contentAccent',
  pin: 'div.tfaep54OtpComponent',
  // Groww's keypad inside the OTP or PIN step: digit d is div#numpad98Id<d>, the done key a tick.
  keypad: 'div.otpInput88Numpad',
  // The landing page's "Log in/Sign up" and the sign-in page's "Use other email ID" (auto taps each once).
  landingLogin: 'div[id^="navNotLoggedInContent"] button.mint-btn-default',
  otherEmail: 'div.login121OtherEmail button.mint-btn-default',
  // Every signed-in page with the phone layout: the header avatar, the tabs and the bottom bar.
  avatar: 'div.smh36ProfileIconDiv',
  tabs: 'div.tabs8Parent > div.dp12Tab',
  dashboardTab: 'div.tabs8Parent > div.dp12Tab:nth-of-type(2)',
  bar: 'div.bn11Box > div.rip100ParentWrapper',
  barStocks: 'div.bn11Box > div.rip100ParentWrapper:nth-of-type(1)',
  barFunds: 'div.bn11Box > div.rip100ParentWrapper:nth-of-type(2)',
  // The stocks table.
  stockTable: 'div.holdingTable > table.tb10Table',
  stockSwitch: 'div.holdingTable > table.tb10Table > thead > tr > th:nth-of-type(2)',
  stockCount: 'div.stk12HoldingsHeadingDiv > span.stk12HoldingsCount',
  stockTotals: 'div.stockInvTopFoldDiv div.stockInvStat',
  stockRow: 'div.holdingTable > table.tb10Table > tbody > tr',
  // The funds list.
  fundSwitch: 'div.inv263AllInvestmentSpace div[id^="SortByToggler"]',
  // Groww renders the rows in a tbody outside any table: a page parsed from HTML drops that tag.
  fundRow: 'div.inv263AllInvestmentSpace div.sci11Border > div.sci11NameValueBox',
  fundCount: 'div.ims283PageAccordionTitle > span',
  fundTotals: 'div.pf32Card > div.pf32InvBox',
  stale: 'div.sit283RefreshMe.sit283ButtonIn',
} as const;

/**
 * Sent with every action: the host refuses to act while one of these is drawn. Groww mounts every
 * sheet and popup in a `rodal` container (the fund sheet with Redeem and Invest more, the sort
 * list, the app download popup), kept in the page with display none while hidden.
 */
const BLOCKERS: readonly string[] = ['div.rodal', 'dialog[open]', '[role="dialog"]', '[aria-modal="true"]'];

const SECURITY_TEXT = /(reset|change|update) your (password|pin)|password (has )?expired|unusual activity|suspicious|too many attempts|account (is )?(locked|blocked)/i;

function pathOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.origin === ORIGIN ? u.pathname.replace(/\/+$/, '') || '/' : null;
  } catch {
    return null;
  }
}

// The signed-in routes the reader knows (https://groww.in/stocks/user/explore,
// https://groww.in/stocks/user/investments, https://groww.in/mutual-funds/user/dashboard). Any
// other route stops the step. The sign-in routes are https://groww.in/login,
// https://groww.in/login/device-register and https://groww.in/login/enter (pre_login).
const STOCKS_HOME = '/stocks/user/explore';
const STOCKS_LIST = '/stocks/user/investments';
const FUNDS_LIST = '/mutual-funds/user/dashboard';
const SIGNED_IN = [STOCKS_HOME, STOCKS_LIST, FUNDS_LIST];

/** Signed in, with the phone site's header avatar and its two-item bottom bar. */
function isSignedIn(doc: Document): boolean {
  return doc.querySelectorAll(SEL.avatar).length === 1 && doc.querySelectorAll(SEL.bar).length === 2;
}

/** A shown sheet, popup or dialog. A hidden rodal carries display none in its own style. */
function overlayShown(doc: Document): boolean {
  return Array.from(doc.querySelectorAll(BLOCKERS.join(', '))).some((el) => isActionable(el));
}

/** The page's text as a person reads it: scripts, styles and templates left out. */
function shownText(doc: Document): string {
  const body = doc.body?.cloneNode(true) as HTMLElement | undefined;
  if (!body) return '';
  for (const el of Array.from(body.querySelectorAll('script, style, noscript, template'))) el.remove();
  return text(body);
}

/** A sign-in page that says the account is locked, or that the password or PIN must change. Never a signed-in page. */
function isSecurityPrompt(doc: Document): boolean {
  return !isSignedIn(doc) && SECURITY_TEXT.test(shownText(doc));
}

/** Which list the page is, if it is one: the stocks table, or the funds list. */
function listOf(url: string, doc: Document): GrowwSection | null {
  const p = pathOf(url);
  const tab = Array.from(doc.querySelectorAll(SEL.tabs));
  const onDashboard = tab.length === 2 && text(tab[1]) === 'Dashboard' && tab[1].classList.contains('contentAccent');
  if (!onDashboard) return null;
  if (p === STOCKS_LIST && doc.querySelectorAll(SEL.stockTable).length === 1) return 'stocks';
  if (p === FUNDS_LIST && doc.querySelectorAll(SEL.fundSwitch).length === 1) return 'funds';
  return null;
}

function classifyView(url: string, doc: Document): View {
  if (isSecurityPrompt(doc)) return 'security_prompt';
  const p = pathOf(url);
  if (p === null) return 'unknown';
  if (isSignedIn(doc)) {
    if (!SIGNED_IN.includes(p)) return 'unknown';
    return listOf(url, doc) ? 'accounts' : 'home';
  }
  // The landing page, the sign-in steps on /login, the OTP and the PIN.
  if (p === '/' && doc.querySelector(SEL.loginButton)) return 'login';
  if (p === '/login' || p === '/login/device-register' || p === '/login/enter') return 'login';
  return 'unknown';
}

/**
 * The page's one sign-in button (button.mint-btn-default) with the label `want` (any case). `shown`:
 * it must also be enabled (a button the app taps now). NEXT and SUBMIT are disabled until their
 * field is typed, so the form is found without it and the engine checks the button before its tap.
 */
function signInButton(doc: Document, want: string, shown = false): boolean {
  const all = doc.querySelectorAll(SEL.loginButton);
  return all.length === 1 && (!shown || isActionable(all[0])) && text(all[0]).toLowerCase() === want.toLowerCase();
}

/**
 * The keypad inside `step` (the OTP or the PIN component): ten digit keys and a done key, each once
 * on the page, as selectors for digit 0 to 9; else null.
 */
function keypadKeys(doc: Document, step: string): string[] | null {
  if (doc.querySelectorAll(step).length !== 1 || doc.querySelectorAll(`${step} ${SEL.keypad}`).length !== 1) return null;
  const keys = Array.from({ length: 10 }, (_, d) => `${step} ${SEL.keypad} div[id="numpad98Id${d}"]`);
  const all = [...keys, `${step} ${SEL.keypad} div[id="numpad98Iddone"]`];
  return all.every((k) => doc.querySelectorAll(k).length === 1 && isActionable(doc.querySelector(k) as Element)) ? keys : null;
}

/** Exactly one actionable element for `selector` whose text is `want`, or null. */
function one(doc: Document, selector: string, want: string): Element | null {
  const els = doc.querySelectorAll(selector);
  return els.length === 1 && isActionable(els[0]) && text(els[0]) === want ? els[0] : null;
}

/** The click that moves a column switch on, when it shows a column the reader knows but does not read. */
function switchColumn(doc: Document, selector: string, known: ReadonlySet<string>): Action | Stage {
  const els = doc.querySelectorAll(selector);
  if (els.length !== 1 || !isActionable(els[0])) return { type: 'blocked', reason: 'unknown_page' };
  const now = text(els[0]);
  if (now === CURRENT_COLUMN) return { type: 'ready' };
  return known.has(now) ? { type: 'click', selector, label: 'Show current values' } : { type: 'blocked', reason: 'unknown_page' };
}

/** The next step towards `section`'s list from a signed-in page. */
function towards(section: GrowwSection, url: string, doc: Document): Action | Stage {
  const p = pathOf(url) ?? '';
  const active = Array.from(doc.querySelectorAll(SEL.bar)).map((b) => b.querySelector('div.bn11ActiveText') !== null);
  const onStocks = active[0] && !active[1] && (p === STOCKS_HOME || p === STOCKS_LIST);
  const onFunds = active[1] && !active[0] && p === FUNDS_LIST;
  if (!onStocks && !onFunds) return { type: 'blocked', reason: 'unknown_page' };
  const want = section === 'stocks' ? onStocks : onFunds;
  if (!want && section === 'stocks') return one(doc, SEL.barStocks, 'Stocks') ? { type: 'click', selector: SEL.barStocks, label: 'Stocks' } : { type: 'blocked', reason: 'unknown_page' };
  if (!want) return one(doc, SEL.barFunds, 'Mutual Funds') ? { type: 'click', selector: SEL.barFunds, label: 'Mutual Funds' } : { type: 'blocked', reason: 'unknown_page' };
  if (listOf(url, doc) === section) {
    // The rows and the column: the list must show each row's current value.
    if (section === 'stocks') {
      if (doc.querySelectorAll(SEL.stockRow).length === 0) return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.stockRow }, timeoutMs: 15_000, label: 'the stocks list' };
      return switchColumn(doc, SEL.stockSwitch, STOCK_COLUMNS);
    }
    if (doc.querySelectorAll(SEL.fundRow).length === 0) return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.fundRow }, timeoutMs: 15_000, label: 'the funds list' };
    if (doc.querySelector(SEL.stale)) return { type: 'blocked', reason: 'unknown_page' };
    return switchColumn(doc, SEL.fundSwitch, FUND_COLUMNS);
  }
  // On the stocks Explore tab: open Dashboard.
  if (p !== STOCKS_HOME) return { type: 'blocked', reason: 'unknown_page' };
  return one(doc, SEL.dashboardTab, 'Dashboard') ? { type: 'click', selector: SEL.dashboardTab, label: 'Dashboard' } : { type: 'blocked', reason: 'unknown_page' };
}

const sectionOf = (t: ReadTarget): GrowwSection | null => (t.section === 'stocks' || t.section === 'funds' ? t.section : null);

export const growwAdapter: ProviderAdapter = {
  provider: GROWW_ENTRY.id,
  pathWords: ['login', 'device-register', 'enter', 'stocks', 'user', 'explore', 'investments', 'mutual-funds', 'dashboard'],
  actionLabels: ['Dashboard', 'Stocks', 'Mutual Funds', 'Show current values', 'the stocks list', 'the funds list', 'Log in', 'Use other email ID'],
  displayName: GROWW_ENTRY.displayName,
  targets: ['holdings'],
  sections: { holdings: GROWW_SECTIONS },
  origins: GROWW_ENTRY.origins,
  loginUrl: GROWW_ENTRY.loginUrl as string,
  maintenancePages: GROWW_ENTRY.maintenancePages,
  layouts: ['mobile'],
  views: ['login', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: GROWW_ENTRY.maxLoginMode,
  // Autofill and auto: a sign-in step with nothing for the app (the landing page, the email choice,
  // the OTP in autofill) waits for the person.
  waitsOnLoginSteps: true,
  maxCaptchaAttempts: GROWW_ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: GROWW_ENTRY.loginAttemptLimit,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    return { view: classifyView(page.url, page.doc), layout: 'mobile' };
  },

  urlState(url: string): UrlState {
    const p = pathOf(url);
    if (p === null) return 'unknown';
    if (SIGNED_IN.includes(p)) return 'post_login';
    if (p === '/' || p === '/login' || p.startsWith('/login/')) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return { type: 'blocked', reason: 'unknown_page' };
      case 'login': {
        // During a read, a sign-in page means the session ended.
        if (goal.kind !== 'login' || goal.mode !== 'auto') return { type: 'needs_user', kind: 'login' };
        const doc = page.doc;
        const p = pathOf(page.url);
        // Auto: the landing page's "Log in/Sign up", then "Use other email ID", each once on its page.
        const tapped = goal.tapped ?? [];
        const tap = (sel: string, want: string) => doc.querySelectorAll(sel).length === 1 && signInButton(doc, want, true) && !tapped.includes(sel);
        if (p === '/' && tap(SEL.landingLogin, 'Log in/Sign up')) return { type: 'click', selector: SEL.landingLogin, label: 'Log in' };
        if (p === '/login' && !doc.querySelector(SEL.email) && !doc.querySelector(SEL.password) && tap(SEL.otherEmail, 'Use other email ID')) {
          return { type: 'click', selector: SEL.otherEmail, label: 'Use other email ID' };
        }
        // The OTP step: asked in the app, tapped on the keypad.
        if (p === '/login/device-register' && keypadKeys(doc, SEL.otp)) return { type: 'needs_user', kind: 'otp' };
        return { type: 'needs_user', kind: 'login' };
      }
    }
    if (overlayShown(page.doc)) return { type: 'blocked', reason: 'unknown_page' };
    if (goal.kind === 'login') return { type: 'ready' };
    const section = sectionOf(goal.target);
    return section ? towards(section, page.url, page.doc) : { type: 'blocked', reason: 'unknown_page' };
  },

  // No logout: Groww's phone site has no Log out once signed in, and the app deletes the session after the run.

  // The reader never loads a URL of its own on a signed-in page: every page comes from a tap.
  recoverUrl(): string | null {
    return null;
  },

  /**
   * Each sign-in step's own field: the email and NEXT, the login password (never the PIN: the vault's
   * password field is the PIN) and SUBMIT, or the PIN on the keypad and its done key.
   */
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login') return null;
    const doc = page.doc;
    const p = pathOf(page.url);
    if (p === '/login' && doc.querySelectorAll(SEL.email).length === 1 && !doc.querySelector(SEL.password) && signInButton(doc, 'NEXT')) {
      return { username: SEL.email, submit: SEL.loginButton };
    }
    if (p === '/login' && doc.querySelectorAll(SEL.password).length === 1 && !doc.querySelector(SEL.email) && signInButton(doc, 'SUBMIT')) {
      return { loginPassword: SEL.password, submit: SEL.loginButton };
    }
    const keys = p === '/login/enter' ? keypadKeys(doc, SEL.pin) : null;
    return keys ? { passwordKeys: keys, submit: `${SEL.pin} ${SEL.keypad} div[id="numpad98Iddone"]` } : null;
  },

  // The OTP step: the code goes on the keypad, then the done key.
  otpForm(page: ParsedPage, c: Classification): CodeForm | null {
    if (c.view !== 'login' || pathOf(page.url) !== '/login/device-register') return null;
    const keys = keypadKeys(page.doc, SEL.otp);
    if (!keys) return null;
    const form: CodeForm = { input: `${SEL.otp} ${SEL.keypad}`, keys, submit: `${SEL.otp} ${SEL.keypad} div[id="numpad98Iddone"]` };
    // "Resend OTP" sits under Groww's own keypad, which covers it on a phone, and the page does not
    // scroll (kupraki, 2026-12-26): the app's prompt offers it instead. Only the one line that says
    // exactly that (not a countdown).
    const resend = page.doc.querySelectorAll(SEL.otpResend);
    if (resend.length === 1 && /^resend otp$/i.test((resend[0].textContent ?? '').replace(/\s+/g, ' ').trim())) form.resend = SEL.otpResend;
    return form;
  },

  captchaForm(): CaptchaForm | null {
    return null;
  },

  /**
   * The holdings of the list on this page. With a section, the page must be that part's list;
   * without one (a saved page checked on its own), the list the page shows is read.
   */
  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    const doc = page.doc;
    if (classifyView(page.url, doc) !== 'accounts' || overlayShown(doc)) return [GROWW_UNREADABLE];
    const list = listOf(page.url, doc);
    const want = target.section === undefined ? list : sectionOf(target);
    if (!list || want !== list) return [GROWW_UNREADABLE];
    if (list === 'funds' && doc.querySelector(SEL.stale)) return [GROWW_UNREADABLE];
    return (list === 'stocks' ? readStocks(doc) : readFunds(doc)) ?? [GROWW_UNREADABLE];
  },
};

export { SEL as GROWW_SEL, BLOCKERS as GROWW_BLOCKERS };
