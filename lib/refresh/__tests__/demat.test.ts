/** The depository section check (lib/refresh/demat.ts), on made-up rows only. */
import { allowedDiffPaise, isIsin, parseAmount, parseDecimal, readDematSection, type DematLine } from '../demat';
import { cleanHoldings } from '../engine';
import { dematHoldings } from '../holdings';

// Made-up ISINs: issuer code ZZ0x is not one any company holds. The last digit is the ISO 6166 check digit.
const SHARE_A = 'INEZZ0A01010';
const SHARE_B = 'INEZZ0B01018';
const BOND_C = 'INEZZ0C07013';
const MF_D = 'INFZZ0A01019';
const GSEC_E = 'IN00ZZ0A0012';

const line = (over: Partial<DematLine>): DematLine => ({ account: '0042', isin: SHARE_A, kind: 'demat_share', units: '10', price: '123.45', value: '1,234.50', ...over });

describe('ISIN', () => {
  it('takes a made-up ISIN with its check digit', () => {
    for (const s of [SHARE_A, SHARE_B, BOND_C, MF_D, GSEC_E]) expect(isIsin(s)).toBe(true);
  });

  it('refuses a wrong check digit, a scrubbed ISIN, lower case and other countries', () => {
    expect(isIsin('INEZZ0A01011')).toBe(false);
    expect(isIsin('INE000000000')).toBe(false);
    expect(isIsin('inezz0a01010')).toBe(false);
    expect(isIsin('USZZ0A010101')).toBe(false);
    expect(isIsin('INEZZ0A0101')).toBe(false);
    expect(isIsin('')).toBe(false);
  });
});

describe('numbers', () => {
  it('reads Indian and plain grouping', () => {
    expect(parseAmount('1,23,456.78')).toBe(123456.78);
    expect(parseAmount('123,456.78')).toBe(123456.78);
    expect(parseAmount('\u20b9 1,234')).toBe(1234);
    expect(parseDecimal('1,234.5678')).toEqual({ value: 1234.5678, decimals: 4 });
  });

  it('refuses signs, dashes, words and extra decimals', () => {
    for (const s of ['-1.00', '(100.00)', '-', '--', 'NA', '', '1.234', '1,2,3', '123,45,678', '007', '00,123', '1,23,4567']) expect(parseAmount(s)).toBeNaN();
    expect(parseAmount('0.50')).toBe(0.5);
    for (const s of ['-1', '1.23456', 'x']) expect(parseDecimal(s)).toBeNull();
  });

  it('allows half a step of the price for each unit, and half a paisa', () => {
    // 10 units at 123.45: half a paisa times 10, plus half a paisa, is 5.5 paise, rounded up to 6.
    expect(allowedDiffPaise({ value: 10, decimals: 0 }, { value: 123.45, decimals: 2 })).toBe(6);
    // 1 unit at 123.45: half a paisa plus half a paisa is exactly 1 paisa, not rounded up to 2.
    expect(allowedDiffPaise({ value: 1, decimals: 0 }, { value: 123.45, decimals: 2 })).toBe(1);
    expect(allowedDiffPaise({ value: 99, decimals: 0 }, { value: 123.45, decimals: 2 })).toBe(50);
    // 100.5 units at 20.1234: 0.005025 rupees plus 0.005 is just over 1 paisa, so 2.
    expect(allowedDiffPaise({ value: 100.5, decimals: 1 }, { value: 20.1234, decimals: 4 })).toBe(2);
  });
});

describe('a demat section', () => {
  it('saves each share and bond with its units, price and ref', () => {
    const out = readDematSection(
      [line({}), line({ isin: BOND_C, kind: 'demat_bond', units: '5', price: '1,000.00', value: '5,000.00', maturityDate: '2030-03-31' })],
      '6,234.50',
    );
    expect(out).toEqual([
      { ref: `0042-${SHARE_A}`, kind: 'demat_share', label: 'Share', valuePaise: 123450, units: 10, priceMicros: 123450000 },
      { ref: `0042-${BOND_C}`, kind: 'demat_bond', label: 'Bond', valuePaise: 500000, units: 5, priceMicros: 1000000000, maturityDate: '2030-03-31' },
    ]);
    expect(cleanHoldings(out, 'holdings')).toHaveLength(2);
  });

  it('counts rows it does not save toward the total', () => {
    const out = readDematSection([line({}), line({ isin: MF_D, kind: 'other', units: '100.000', price: '20.0000', value: '2,000.00' })], '3,234.50');
    expect(out?.map((h) => h.ref)).toEqual([`0042-${SHARE_A}`]);
  });

  it('gives an empty list when no row is one it saves', () => {
    expect(readDematSection([line({ isin: MF_D, kind: 'other' })], '1,234.50')).toEqual([]);
  });

  it('refuses the whole section on any doubt', () => {
    const ok = line({});
    const cases: [string, DematLine[], string][] = [
      ['no rows', [], '0'],
      ['a total of 0', [line({ units: '1', price: '0', value: '0.00' })], '0.00'],
      ['a total that does not read', [ok], 'NA'],
      ['a total off by a paisa', [ok], '1,234.51'],
      ['a value off units times price', [line({ value: '1,234.60' })], '1,234.60'],
      ['a value that does not read', [line({ value: '-' })], '1,234.50'],
      ['no price', [line({ price: '' })], '1,234.50'],
      ['a price of 0 beside a priced row', [line({ isin: SHARE_B, units: '5', price: '0.00', value: '0.00' }), ok], '1,234.50'],
      ['a kind the adapter may not name', [line({ kind: 'nps_scheme' as DematLine['kind'] })], '1,234.50'],
      ['0 units', [line({ units: '0', value: '0.00' }), line({ isin: SHARE_B })], '1,234.50'],
      ['a scrubbed ISIN', [line({ isin: 'INE000000000' })], '1,234.50'],
      ['a wrong check digit', [line({ isin: 'INEZZ0A01011' })], '1,234.50'],
      ['an ISIN twice in one account', [ok, ok], '2,469.00'],
      ['an account that is not 4 digits', [line({ account: '42' })], '1,234.50'],
      ['a maturity on a share', [line({ maturityDate: '2030-03-31' })], '1,234.50'],
      ['a maturity that is not a day', [line({ kind: 'demat_bond', maturityDate: '2030-02-30' })], '1,234.50'],
    ];
    for (const [name, lines, total] of cases) expect([name, readDematSection(lines, total)]).toEqual([name, null]);
  });

  it('keeps one ISIN in two accounts apart', () => {
    const out = readDematSection([line({}), line({ account: '0099' })], '2,469.00');
    expect(out?.map((h) => h.ref)).toEqual([`0042-${SHARE_A}`, `0099-${SHARE_A}`]);
  });
});

describe('demat holdings built directly', () => {
  const row = { account: '0042', isin: SHARE_A, kind: 'demat_share' as const, units: 1, priceRupees: 10, valueRupees: 10 };

  it('are refused by the engine when the ISIN, the account or a maturity does not check out', () => {
    for (const bad of [{ isin: 'INEZZ0A01011' }, { account: '42' }, { maturityDate: '2030-03-31' }]) {
      const out = dematHoldings([{ ...row, ...bad }]);
      expect(out[0].ref).toBe('');
      expect(() => cleanHoldings(out, 'holdings')).toThrow();
    }
  });

  it('are refused by the engine when a number does not read', () => {
    expect(() => cleanHoldings(dematHoldings([{ ...row, priceRupees: NaN }]), 'holdings')).toThrow();
    expect(() => cleanHoldings(dematHoldings([{ ...row, valueRupees: NaN }]), 'holdings')).toThrow();
  });
});
