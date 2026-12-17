/**
 * Helpers adapters use to turn what a page shows into holdings. Provider-agnostic: an adapter
 * decides what its page means, these only fix how an amount becomes paise and how a holding gets
 * a stable, value-free ref. The engine checks every holding again (cleanHoldings in engine.ts).
 */
import type { HoldingKind, HoldingRead } from './types';

/**
 * Rupees (as a page shows them, with paise) to whole paise. Anything that is not a finite number
 * becomes NaN, which the engine refuses, so an unreadable amount fails the read instead of saving 0.
 */
export function rupeesToPaise(rupees: number): number {
  if (typeof rupees !== 'number' || !Number.isFinite(rupees)) return NaN;
  const paise = Math.round(rupees * 100);
  return Number.isSafeInteger(paise) ? paise : NaN;
}

const KIND_LABEL: Readonly<Record<HoldingKind, string>> = {
  savings: 'Savings',
  current: 'Current',
  account: 'Account',
  fixed_deposit: 'Fixed deposit',
  epf_account: 'EPF account',
  nps_scheme: 'NPS scheme',
};

/** A bank account read from a list: its last 4 digits are its ref. `kind` null: the page did not say. */
export function accountHolding(last4: string, kind: 'savings' | 'current' | null, balanceRupees: number): HoldingRead {
  const k: HoldingKind = kind ?? 'account';
  return { ref: last4, kind: k, label: KIND_LABEL[k], valuePaise: rupeesToPaise(balanceRupees) };
}

export interface DepositRow {
  /** Principal (or the deposit's own amount) in rupees. */
  amountRupees: number;
  /** ISO YYYY-MM-DD, or '' when the page did not show it (the engine then refuses the read). */
  maturityDate: string;
  /** Last 4 digits of the deposit's own number, when the page shows it. */
  last4?: string;
}

/**
 * Fixed deposits as holdings. A deposit whose number the page shows has `fd-<last4>` as its ref.
 * One without gets `fd-<maturity date>`, and deposits that share a date are told apart by amount
 * order (`-2`, `-3`), so the same list gives the same refs on every read. A list where two
 * deposits share a last 4 is left with a repeated ref, which the engine refuses.
 */
export function depositHoldings(rows: readonly DepositRow[]): HoldingRead[] {
  const order = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.maturityDate.localeCompare(b.r.maturityDate) || a.r.amountRupees - b.r.amountRupees || a.i - b.i);
  const seen = new Map<string, number>();
  const refs = new Array<string>(rows.length);
  for (const { r, i } of order) {
    if (r.last4 && /^\d{4}$/.test(r.last4)) {
      refs[i] = `fd-${r.last4}`;
      continue;
    }
    const base = `fd-${r.maturityDate.replace(/-/g, '') || 'undated'}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    refs[i] = n === 1 ? base : `${base}-${n}`;
  }
  return rows.map((r, i) => ({
    ref: refs[i],
    kind: 'fixed_deposit',
    label: KIND_LABEL.fixed_deposit,
    valuePaise: rupeesToPaise(r.amountRupees),
    maturityDate: r.maturityDate,
  }));
}

/**
 * EPF member IDs as holdings: one per member ID, worth its employee and employer shares. Each ref
 * is `mid-` and the member ID's last 4 digits; when two member IDs share them, every ref uses the
 * last 7 (the member serial) so the same list gives the same refs on every read. A list that still
 * repeats a ref is left so, and the engine refuses it.
 */
export function epfHoldings(rows: readonly { digits: string; rupees: number }[]): HoldingRead[] {
  const tail = (n: number) => rows.map((r) => (r.digits.length >= n ? r.digits.slice(-n) : ''));
  const four = tail(4);
  const refs = new Set(four).size === four.length ? four : tail(7);
  return rows.map((r, i) => ({
    ref: refs[i] ? `mid-${refs[i]}` : '',
    kind: 'epf_account',
    label: KIND_LABEL.epf_account,
    valuePaise: rupeesToPaise(r.rupees),
  }));
}

export interface NpsSchemeRow {
  tier: 1 | 2;
  /** A short, value-free key for the scheme, chosen by the adapter (letters, digits, dots, dashes). */
  key: string;
  units: number;
  /** NAV in rupees per unit, as the page shows it. */
  navRupees: number;
  valueRupees: number;
}

/** Units as a number with at most 8 decimals (holding_values.units), or NaN. */
function cleanUnits(units: number): number {
  if (typeof units !== 'number' || !Number.isFinite(units) || units < 0) return NaN;
  const r = Math.round(units * 1e8) / 1e8;
  return Number.isFinite(r) ? r : NaN;
}

/**
 * NPS schemes as holdings: one per scheme per tier, ref `t<tier>-<key>`, with its units, NAV (in
 * millionths of a rupee) and value. An unreadable number becomes NaN, which the engine refuses. A
 * list that repeats a ref is left so, and the engine refuses it too.
 */
export function npsHoldings(rows: readonly NpsSchemeRow[]): HoldingRead[] {
  return rows.map((r) => {
    const nav = typeof r.navRupees === 'number' && Number.isFinite(r.navRupees) ? Math.round(r.navRupees * 1e6) : NaN;
    return {
      ref: /^[a-z0-9][a-z0-9.-]{0,30}$/.test(r.key) ? `t${r.tier}-${r.key}` : '',
      kind: 'nps_scheme',
      label: KIND_LABEL.nps_scheme,
      valuePaise: rupeesToPaise(r.valueRupees),
      units: cleanUnits(r.units),
      priceMicros: Number.isSafeInteger(nav) && nav >= 0 ? nav : NaN,
    };
  });
}
