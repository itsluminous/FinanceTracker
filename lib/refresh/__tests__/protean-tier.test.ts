/**
 * The Protean reader's checks on made-up numbers: how a tier's schemes are read, and every way a
 * tier is refused whole. No Protean page is involved yet.
 */
import { cleanHoldings } from '../engine';
import { npsHoldings } from '../holdings';
import { allowedDiffPaise, parseAmount, parseDecimal, readTier, schemeKey, tierOf, type SchemeLine } from '../adapters/protean';

const line = (name: string, units: string, nav: string, value: string): SchemeLine => ({ name, units, nav, value });

// Made-up: 1,234.5678 units at 45.6789 = 56,393.699... shown as 56,393.70.
const E = line('SBI Pension Fund Scheme E - Tier I', '1,234.5678', '45.6789', '56,393.70');
// Made-up: 2,000.0000 units at 30.1234 = 60,246.80.
const C = line('LIC Pension Fund Scheme C - Tier I', '2,000.0000', '30.1234', '60,246.80');
// Made-up: 500.2500 units at 25.0000 = 12,506.25.
const G = line('UTI Retirement Solutions Scheme G - Tier I', '500.2500', '25.0000', '12,506.25');

describe('Protean number parsing', () => {
  it('reads Indian and plain grouping with a rupee sign, and refuses anything else', () => {
    expect(parseAmount('\u20b9 1,23,456.78')).toBe(123456.78);
    expect(parseAmount('123456.78')).toBe(123456.78);
    expect(parseAmount('Rs. 0.50')).toBe(0.5);
    for (const bad of ['', '-1.00', '12,34', '1.234', '1,23,456.789', 'NA', '(100.00)']) expect(parseAmount(bad)).toBeNaN();
  });

  it('reads units and NAV with their decimals, up to 4', () => {
    expect(parseDecimal('1,234.5678')).toEqual({ value: 1234.5678, decimals: 4 });
    expect(parseDecimal('25')).toEqual({ value: 25, decimals: 0 });
    for (const bad of ['', '1.23456', '-3.1', 'abc', '1,2.3']) expect(parseDecimal(bad)).toBeNull();
  });

  it('knows a scheme by its fund and asset class, and nothing else', () => {
    expect(schemeKey('SBI Pension Fund Scheme E - Tier I')).toBe('sbi-e');
    expect(schemeKey('KOTAK MAHINDRA PENSION FUND LIMITED SCHEME C - TIER II')).toBe('kotak-c');
    expect(schemeKey('NPS TRUST- A/C UTI RETIREMENT SOLUTIONS LIMITED SCHEME G - TIER I POP')).toBe('uti-g');
    expect(schemeKey('Aditya Birla Sun Life Pension Scheme A - Tier I')).toBe('absl-a');
    expect(schemeKey('Unknown Fund Scheme E - Tier I')).toBeNull();
    expect(schemeKey('SBI Pension Fund - Tier I')).toBeNull();
    expect(schemeKey('SBI Scheme E and Scheme G')).toBeNull();
  });

  it('tells Tier I from Tier II', () => {
    expect(tierOf('Tier I')).toBe(1);
    expect(tierOf('TIER-I Investment')).toBe(1);
    expect(tierOf('Tier II')).toBe(2);
    expect(tierOf('Tier I and Tier II')).toBeNull();
    expect(tierOf('Holdings')).toBeNull();
  });
});

describe('Protean tier check', () => {
  it('reads a tier whose schemes match units times NAV and add up to the total', () => {
    const got = readTier(1, [E, C, G], '1,29,146.75');
    expect(got).toEqual([
      { ref: 't1-sbi-e', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 5639370, units: 1234.5678, priceMicros: 45678900 },
      { ref: 't1-lic-c', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 6024680, units: 2000, priceMicros: 30123400 },
      { ref: 't1-uti-g', kind: 'nps_scheme', label: 'NPS scheme', valuePaise: 1250625, units: 500.25, priceMicros: 25000000 },
    ]);
  });

  it('gives Tier II refs their own tier', () => {
    const got = readTier(2, [line('SBI Pension Fund Scheme E - Tier II', '10.0000', '20.0000', '200.00')], '200.00');
    expect(got?.map((h) => h.ref)).toEqual(['t2-sbi-e']);
  });

  it('allows only the rounding the shown decimals explain', () => {
    // 4-decimal units and NAV: half a step each, carried through the product, plus half a paisa.
    expect(allowedDiffPaise({ value: 1234.5678, decimals: 4 }, { value: 45.6789, decimals: 4 })).toBe(7);
    expect(allowedDiffPaise({ value: 100000, decimals: 4 }, { value: 50, decimals: 4 })).toBe(501);
    // A value off by more than that is refused; one within it is read.
    expect(readTier(1, [line('SBI Pension Fund Scheme E - Tier I', '1,234.5678', '45.6789', '56,393.78')], '56,393.78')).toBeNull();
    expect(readTier(1, [line('SBI Pension Fund Scheme E - Tier I', '1,234.5678', '45.6789', '56,393.76')], '56,393.76')).not.toBeNull();
  });

  it('refuses the whole tier on any doubt', () => {
    const refused: [string, SchemeLine[], string][] = [
      ['a sum one paisa off the total', [E, C, G], '1,29,146.76'],
      ['a total of 0 (the page has not loaded)', [line('SBI Pension Fund Scheme E - Tier I', '0.0000', '0.0000', '0.00')], '0.00'],
      ['no schemes', [], '100.00'],
      ['a repeated scheme', [E, E], '1,12,787.40'],
      ['an unknown scheme', [line('Some Fund Scheme E - Tier I', '10.0000', '20.0000', '200.00')], '200.00'],
      ['a value that is not units times NAV', [line('SBI Pension Fund Scheme E - Tier I', '10.0000', '20.0000', '210.00')], '210.00'],
      ['units that do not read', [line('SBI Pension Fund Scheme E - Tier I', 'NA', '20.0000', '200.00')], '200.00'],
      ['a NAV that does not read', [line('SBI Pension Fund Scheme E - Tier I', '10.0000', '', '200.00')], '200.00'],
      ['a value that does not read', [line('SBI Pension Fund Scheme E - Tier I', '10.0000', '20.0000', '-200.00')], '-200.00'],
      ['a total that does not read', [E], 'Total'],
    ];
    for (const [why, lines, total] of refused) expect({ why, got: readTier(1, lines, total) }).toEqual({ why, got: null });
  });
});

describe('NPS holdings through the engine check', () => {
  it('the engine keeps a read tier as it is, under the holdings target only', () => {
    const tier = readTier(1, [E, C, G], '1,29,146.75');
    expect(cleanHoldings(tier, 'holdings')).toEqual(tier);
    expect(() => cleanHoldings(tier, 'balances')).toThrow();
  });

  it('the engine refuses a scheme whose units, NAV or value did not read', () => {
    const ok = { tier: 1 as const, key: 'sbi-e', units: 10, navRupees: 20, valueRupees: 200 };
    for (const bad of [{ units: NaN }, { navRupees: NaN }, { valueRupees: NaN }, { units: -1 }, { key: 'Bad Key' }]) {
      expect(() => cleanHoldings(npsHoldings([{ ...ok, ...bad }]), 'holdings')).toThrow();
    }
    expect(cleanHoldings(npsHoldings([ok]), 'holdings')).toHaveLength(1);
  });
});
