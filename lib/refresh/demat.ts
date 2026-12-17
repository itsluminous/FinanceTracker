/**
 * Checks shared by the readers of demat holdings: the depositories (CDSL Easi in adapters/cdsl.ts,
 * NSDL IDeAS in adapters/nsdl.ts) and the brokers (Zerodha in adapters/zerodha.ts). Nothing here
 * knows any site's pages: an adapter finds a demat account's rows and its total on its own page,
 * decides each row's kind, then hands the raw cell text here.
 *
 * A section (one demat account's list, or one kind within it, as the page totals it) is saved
 * whole or not at all. It is refused when:
 * - a cell does not read as a number, or a row has no price or a price of 0
 * - a row's kind is not one the adapter may name
 * - an ISIN does not have its shape or its check digit does not match
 * - the same ISIN shows twice in one account
 * - a row's value is not its units times its price within the rounding the page's decimals allow
 * - the rows do not add up to the section's total to the paisa, or the total is 0 (what a page
 *   that has not finished loading shows)
 * Rows of a kind the reader does not save ('other': for a depository, a mutual fund unit, an ETF or
 * a gold bond) still count toward the total, so a total that covers them is checked, but they are
 * not saved. A kind a reader cannot name at all is the adapter's to refuse before it gets here.
 */
import { DEMAT_HOLDING_KINDS, dematHoldings, isIsin, type DematRow } from './holdings';

export { isIsin };
import type { HoldingRead } from './types';

/**
 * The whole part of a number: Indian grouping (1,23,45,678), plain grouping (12,345,678) or none,
 * with no leading zero. Anything else (123,45,678 or 007) does not read.
 */
const WHOLE = '(?:[1-9][0-9]?(?:,[0-9]{2})*,[0-9]{3}|[1-9][0-9]{0,2}(?:,[0-9]{3})+|0|[1-9][0-9]*)';
/** An amount: at most 2 decimals. */
const AMOUNT = new RegExp(`^${WHOLE}(?:\\.[0-9]{1,2})?$`);
/** Units or a price: up to 4 decimals. */
const DECIMAL = new RegExp(`^${WHOLE}(?:\\.([0-9]{1,4}))?$`);

/** A number the page showed, with how many decimals it showed (they set the rounding allowed). */
export interface Shown {
  value: number;
  decimals: number;
}

function strip(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(/^(?:\u20b9|rs\.?|inr)\s*/i, '');
}

/** "1,23,456.78" to 123456.78. Anything else (a sign, words, a dash, empty) is NaN. */
export function parseAmount(raw: string): number {
  const s = strip(raw);
  if (!AMOUNT.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

/** Units or a price with up to 4 decimals, or null. */
export function parseDecimal(raw: string): Shown | null {
  const s = strip(raw);
  const m = DECIMAL.exec(s);
  if (!m) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? { value: n, decimals: m[1]?.length ?? 0 } : null;
}

/**
 * The most a shown value may differ from units times price, in paise: half a step of the price's
 * last shown decimal, times the units, plus half a paisa for the value's own rounding, rounded up.
 * Units count as exact: a depository holds them to their own decimals (whole shares, mutual fund
 * units to 3 places) and shows them so. A page that rounded them would show values off by more,
 * and the section is refused.
 */
export function allowedDiffPaise(units: Shown, price: Shown): number {
  const rupees = 0.5 * 10 ** -price.decimals * units.value + 0.005;
  // The small subtraction keeps a bound that is a whole number of paise from rounding up past it.
  return Math.ceil(rupees * 100 - 1e-9);
}

/** What a row is, as the adapter decided from its own page. 'other' counts toward the total and is not saved. */
export type DematKind = DematRow['kind'] | 'other';

/** One holding row as the page shows it: raw cell text, plus what the adapter knows about it. */
export interface DematLine {
  /** Last 4 digits of the demat account's own number. */
  account: string;
  isin: string;
  kind: DematKind;
  units: string;
  price: string;
  value: string;
  /** ISO YYYY-MM-DD, for a bond whose page shows its maturity. */
  maturityDate?: string;
}

const KINDS: readonly DematKind[] = [...DEMAT_HOLDING_KINDS, 'other'];

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function isIsoDay(s: string): boolean {
  const m = ISO_DAY.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/**
 * One section's rows as holdings, or null when anything is in doubt (see the file header). Returns
 * an empty list when every row is of a kind the reader does not save.
 */
export function readDematSection(lines: readonly DematLine[], totalRaw: string): HoldingRead[] | null {
  const total = parseAmount(totalRaw);
  if (lines.length === 0 || !Number.isFinite(total) || total <= 0) return null;
  const rows: DematRow[] = [];
  const seen = new Set<string>();
  let sum = 0;
  for (const l of lines) {
    if (!KINDS.includes(l.kind) || !/^[0-9]{4}$/.test(l.account) || !isIsin(l.isin)) return null;
    const key = `${l.account}-${l.isin}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const units = parseDecimal(l.units);
    const price = parseDecimal(l.price);
    const value = parseAmount(l.value);
    if (!units || units.value <= 0 || !price || price.value <= 0 || !Number.isFinite(value)) return null;
    const valuePaise = Math.round(value * 100);
    if (Math.abs(valuePaise - units.value * price.value * 100) > allowedDiffPaise(units, price)) return null;
    sum += valuePaise;
    if (l.maturityDate !== undefined && (l.kind !== 'demat_bond' || !isIsoDay(l.maturityDate))) return null;
    if (l.kind === 'other') continue;
    const row: DematRow = { account: l.account, isin: l.isin, kind: l.kind, units: units.value, priceRupees: price.value, valueRupees: value };
    if (l.maturityDate !== undefined) row.maturityDate = l.maturityDate;
    rows.push(row);
  }
  if (sum !== Math.round(total * 100)) return null;
  return dematHoldings(rows);
}
