/**
 * US stocks are typed in dollars. Amounts are whole cents, and a USD to INR
 * rate is stored as micros: rupees for $1 times 1,000,000, so ₹92.43 is
 * 92430000. Rupees are worked out as cents times the rate, rounded half up to
 * the paisa. The database check (holding_values_usd_check) uses the same rule
 * and refuses a mismatch. A hidden amount never reaches these functions:
 * components/money.tsx decides whether to call them.
 */

/**
 * Largest dollar amount the database takes: 15 digits of cents. Postgres keeps
 * about 16 significant digits when it divides, so above about ₹100 crore its
 * rounding can differ from this one in rare cases, and the save is then refused
 * rather than stored wrong.
 */
export const MAX_USD_CENTS = 999_999_999_999_999;

/** Largest rate the database takes: 12 digits of micros. */
export const MAX_RATE_MICROS = 999_999_999_999;

const MICROS = BigInt(1_000_000);
const HALF_MICROS = BigInt(500_000);

const DOLLARS = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RATE = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** $1,234.56 from 123456 cents. */
export function formatUsd(cents: number): string {
  return `$${DOLLARS.format(cents / 100)}`;
}

/** ₹92.43 from 92430000 micros. Shows up to six decimals, never fewer than two. */
export function formatRate(micros: number): string {
  return `₹${RATE.format(micros / 1_000_000)}`;
}

/**
 * Read what a person typed as dollars: digits, an optional decimal point and
 * up to two decimals. Commas, spaces and a $ are ignored. Null when it is
 * empty, not an amount, or too large to store.
 */
export function inputToCents(text: string): number | null {
  const value = text.replace(/[,\s$]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents <= MAX_USD_CENTS ? cents : null;
}

/** The plain dollar text an input starts with: 123456 cents -> "1234.56". Empty for null. */
export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(2);
}

/**
 * A rate as micros, from the number the rate service sent. It reads the
 * number's shortest decimal form, so 92.43 gives exactly 92430000. More than
 * six decimals round half up. Null for anything that is not a finite rate
 * above 0 that fits.
 */
export function rateToMicros(rate: number): number | null {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
  const text = String(rate);
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  let micros = BigInt(whole) * MICROS + BigInt((fraction.slice(0, 6) || '0').padEnd(6, '0'));
  if (fraction.length > 6 && Number(fraction[6]) >= 5) micros += BigInt(1);
  if (micros <= BigInt(0) || micros > BigInt(MAX_RATE_MICROS)) return null;
  return Number(micros);
}

/**
 * Paise for a dollar amount at a rate: cents times the rate, rounded half up.
 * Null when either is not a whole number of 0 or more, or the result is too
 * large to store.
 */
export function usdToPaise(cents: number, rateMicros: number): number | null {
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(rateMicros) || cents < 0 || rateMicros < 0) return null;
  const paise = (BigInt(cents) * BigInt(rateMicros) + HALF_MICROS) / MICROS;
  return paise <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(paise) : null;
}

/** Lowest and highest USD to INR rate the app believes, in micros (₹1 and ₹10,000). */
export const MIN_BELIEVABLE_RATE_MICROS = 1_000_000;
export const MAX_BELIEVABLE_RATE_MICROS = 10_000_000_000;

/**
 * Read a rate the person typed, as rupees for $1: digits, an optional
 * decimal point and up to six decimals. Spaces and a ₹ are ignored. A comma is
 * refused, not dropped, because "92,31" may mean 92.31 and dropping it would
 * read 9231. Null when it is empty, not a number, or outside ₹1 to ₹10,000.
 */
export function inputToRateMicros(text: string): number | null {
  const value = text.replace(/[\s₹]/g, '');
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const micros = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  return micros >= MIN_BELIEVABLE_RATE_MICROS && micros <= MAX_BELIEVABLE_RATE_MICROS ? micros : null;
}
