/**
 * Amounts are stored as whole paise. Screens show whole rupees in Indian
 * grouping (₹92,35,500). A hidden amount never reaches these functions:
 * components/money.tsx decides whether to call them.
 */

const RUPEES = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** ₹92,35,500 from 923550000 paise. Rounds to the nearest rupee. */
export function formatInr(paise: number): string {
  const rupees = Math.round(paise / 100);
  const sign = rupees < 0 ? '-' : '';
  return `${sign}₹${RUPEES.format(Math.abs(rupees))}`;
}

const RUPEES_EXACT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹2,85,410.40 from 28541040 paise. For the Day-wise page, where the exact saved amount matters. */
export function formatInrExact(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  return `${sign}₹${RUPEES_EXACT.format(Math.abs(paise) / 100)}`;
}

/**
 * Short form for chart axes and the ring centre: ₹92.4L, ₹1.2Cr, ₹45K.
 * The divisor is picked from the largest value on the axis, so every tick
 * on one axis uses the same unit.
 */
export function compactUnit(maxPaise: number): { divisor: number; suffix: string } {
  const rupees = Math.abs(maxPaise) / 100;
  if (rupees >= 1_00_00_000) return { divisor: 1_00_00_000, suffix: 'Cr' };
  if (rupees >= 1_00_000) return { divisor: 1_00_000, suffix: 'L' };
  if (rupees >= 1_000) return { divisor: 1_000, suffix: 'K' };
  return { divisor: 1, suffix: '' };
}

export function formatInrCompact(paise: number, unit = compactUnit(paise)): string {
  const rupees = paise / 100;
  if (unit.divisor === 1) return `₹${Math.round(rupees)}`;
  return `₹${(rupees / unit.divisor).toFixed(1)}${unit.suffix}`;
}

/** The plain rupee text an input starts with: 12345.5 paise -> "123.46". Empty for 0. */
export function paiseToInput(paise: number | undefined): string {
  if (!paise) return '';
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2);
}

/**
 * Read what a person typed as rupees: digits, an optional decimal point and
 * up to two decimals. Commas and spaces are ignored. Empty means 0. Null when
 * it is not an amount or is too large to store safely.
 */
export function inputToPaise(text: string): number | null {
  const value = text.replace(/[,\s₹]/g, '');
  if (value === '') return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Share of a total as a whole percent. 0 when the total is 0. */
export function percentOf(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}
