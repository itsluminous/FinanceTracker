/**
 * Zerodha: Kite (kite.zerodha.com, stocks, ETFs and gold bonds), and Console or Coin if the
 * capture shows the reader needs them (ISINs, direct mutual funds).
 *
 * Everything specific to Zerodha lives in this file and in __fixtures__/zerodha. The checks that do
 * not depend on its pages (ISINs, units times price, section totals) are shared with the depository
 * readers in lib/refresh/demat.ts. The page part (classify, next, logout, selectors) is written from
 * kupraki's scrubbed capture of the site once he has saved it. Until then this file reads nothing:
 * the provider is 'planned' in lib/providers/registry.ts, so no page loads for it and it is not in
 * adapters/index.ts.
 *
 * No real page goes into git, not even a scrubbed one (kupraki, 2026-12-17). The fixtures are pages
 * written by hand in the real pages' shape, with made-up symbols, ISINs, numbers and dates. The real
 * pages stay outside the repo and are checked only by zerodha-capture.local.test.ts, which reads
 * their folder from ZERODHA_CAPTURE_DIR and skips without it.
 *
 * Rules kept here, not in the engine:
 * - user_types only: the person types the client ID, password and the TOTP or app code on Kite's own
 *   page. The app fills nothing.
 * - Kite is a trading site. The reader never taps a row, an instrument, the market watch, a Buy,
 *   Sell, Add, Exit, GTT, order, SIP, Redeem, pledge, Authorise or funds control, and sends no key.
 *   An order window, GTT window or confirm dialog that shows stops the step (blockers).
 * - Only the signed-in person's own holdings are saved. A family or other account view is never
 *   switched to and never read.
 * - One holding per security per account, ref `<client ID last 4>-<ISIN>`, kind from zerodhaKind
 *   below, with units, price and value.
 * - A read is saved whole or not at all. A section in doubt (readDematSection gives null, or a row
 *   whose kind is unknown) refuses the whole read with ZERODHA_UNREADABLE, never only that section:
 *   the sink closes a position a read no longer shows (saveMyHoldings), so a section left out would
 *   read as sold.
 */
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import { readDematSection, type DematKind, type DematLine } from '../demat';
import type { HoldingRead } from '../types';

/** The registry's entry: origins, login page and limits come from there once the reader is built. */
export const ZERODHA_ENTRY: ProviderEntry = (() => {
  const e = providerById('zerodha');
  if (!e) throw new Error('zerodha is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const ZERODHA_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'demat_share', label: 'Share', valuePaise: NaN };

/** What the page shows about one row, as the adapter found it. Raw text, already trimmed. */
export interface ZerodhaInstrument {
  isin: string;
  /** The trading symbol as Kite shows it, with any series suffix (`-BE`, `-GB`). Empty for a fund. */
  symbol: string;
  /** For a mutual fund row only: the category the page shows (Equity, Debt, Hybrid, ...). */
  fundCategory?: string;
  /** Which part of the page the row is in. */
  section: 'stocks' | 'funds';
}

/** Series under which a listed share trades: the normal market and the trade-for-trade segment. */
const SHARE_SERIES = new Set(['', 'EQ', 'BE']);

/** A gold ETF's symbol names gold and not silver (GOLDBEES, a fund house's GOLD, GOLDIETF). */
function isGoldEtfSymbol(base: string): boolean {
  return /GOLD/.test(base) && !/SILV/.test(base);
}

/**
 * The kind a Zerodha row is saved as, or null when the reader cannot say, which refuses the read.
 * Decided from the ISIN's issuer prefix and the symbol, never from a security's name:
 * - INE with no series or EQ or BE: a listed share (demat_share).
 * - IN00 with a symbol starting SGB and series GB: a sovereign gold bond (gold_bond).
 * - INF with a symbol that names gold: a gold ETF (gold_etf).
 * - Any other ETF (equity index, debt, liquid, silver, international), an NCD or other series, and
 *   any other prefix: null, until kupraki says where they count (DECISIONS.md, open questions).
 * - A fund row (INF) with category Equity, Debt or Gold: fund_equity, fund_debt or fund_gold. A
 *   hybrid, solution, index or other fund is null for the same reason.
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
  if (isin.startsWith('INE')) return SHARE_SERIES.has(series) ? 'demat_share' : null;
  if (isin.startsWith('IN00')) return /^SGB/.test(base) && series === 'GB' ? 'gold_bond' : null;
  if (isin.startsWith('INF')) return (series === '' || series === 'EQ') && isGoldEtfSymbol(base) ? 'gold_etf' : null;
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
 * The last 4 digits of a client ID as the page shows it (two or three capital letters, then four to
 * six digits), or null. They key the account in each holding's ref, as a demat account's last 4 do.
 */
export function clientLast4(raw: string): string | null {
  const m = /^\s*[A-Z]{2,3}([0-9]{4,6})\s*$/.exec(raw);
  return m ? m[1].slice(-4) : null;
}

/**
 * One section's rows (Kite's holdings, or the funds list) as holdings, or null when anything is in
 * doubt: a client ID that does not read, a row whose kind zerodhaKind cannot name, or any check
 * readDematSection makes (ISIN, units times price, the section's total to the paisa). An empty
 * section is null too: a page that shows no rows is told apart by its own empty-state text, which
 * the adapter checks before it calls this.
 */
export function readZerodhaSection(clientId: string, rows: readonly ZerodhaRow[], totalRaw: string): HoldingRead[] | null {
  const account = clientLast4(clientId);
  if (account === null || rows.length === 0) return null;
  const lines: DematLine[] = [];
  for (const r of rows) {
    const kind = zerodhaKind(r);
    if (kind === null) return null;
    lines.push({ account, isin: r.isin.trim().toUpperCase(), kind, units: r.units, price: r.price, value: r.value });
  }
  return readDematSection(lines, totalRaw);
}
