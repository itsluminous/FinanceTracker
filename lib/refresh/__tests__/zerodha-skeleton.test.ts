/** The Zerodha reader file before its pages are captured: planned, loaded nowhere, refused if used, and its kind rules. */
import * as fs from 'fs';
import * as path from 'path';
import { holdsClientId, ZERODHA_ENTRY, ZERODHA_UNREADABLE, zerodhaKind, type ZerodhaInstrument } from '../adapters/zerodha';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';
import { isIsin, readDematSection, type DematLine } from '../demat';
import { HOLDING_KINDS } from '../types';
import { providerById, PROVIDER_CATEGORIES } from '@/lib/providers/registry';

// Made-up ISINs: issuer code ZZ (as in demat.test.ts), check digits computed. SGB-shaped ones use IN00ZZ.
const SHARE = 'INEZZ0A01010';
const GOLD_ETF = 'INFZZ0A01019';
const FUND = 'INFZZ0B01017';
const SGB = 'IN00ZZ0A0012';

const stock = (isin: string, symbol: string): ZerodhaInstrument => ({ isin, symbol, section: 'stocks' });
const fund = (fundCategory: string, isin = FUND): ZerodhaInstrument => ({ isin, symbol: '', fundCategory, section: 'funds' });

describe('the Zerodha reader file', () => {
  it('stays planned with no origins, and no adapter runs it, until its reader is built', () => {
    if (ZERODHA_ENTRY.reader === 'planned') {
      expect(ZERODHA_ENTRY.origins).toEqual([]);
      expect(ZERODHA_ENTRY.loginUrl).toBeNull();
      expect(ADAPTER_CODE.zerodha).toBeUndefined();
    }
    expect(ZERODHA_ENTRY.maxLoginMode).toBe('user_types');
  });

  it('gives a holding the engine refuses when a read is in doubt', () => {
    expect(() => cleanHoldings([ZERODHA_UNREADABLE], 'holdings')).toThrow();
  });

  it('keeps no real page in its fixtures, not even a scrubbed one', () => {
    const dir = path.join(__dirname, '../__fixtures__/zerodha');
    if (!fs.existsSync(dir)) return;
    expect(fs.existsSync(path.join(dir, 'real'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(false);
  });

  it('saves every kind it can name inside the categories the registry offers Zerodha for', () => {
    const p = providerById('zerodha');
    const covers = new Set(PROVIDER_CATEGORIES.filter((c) => p?.categories.includes(c.id)).flatMap((c) => c.covers));
    for (const k of ['demat_share', 'gold_etf', 'gold_bond', 'fund_equity', 'fund_debt', 'fund_gold'] as const) expect(covers.has(HOLDING_KINDS[k])).toBe(true);
  });
});

describe('zerodhaKind', () => {
  it('names a listed share, a gold ETF and a gold bond from the ISIN prefix and the symbol', () => {
    expect([SHARE, GOLD_ETF, FUND, SGB].every(isIsin)).toBe(true);
    expect(zerodhaKind(stock(SHARE, 'ZZTESTCO'))).toBe('demat_share');
    expect(zerodhaKind(stock(SHARE, 'ZZTESTCO-BE'))).toBe('demat_share');
    expect(zerodhaKind(stock(SHARE, 'Z&ZCO'))).toBe('demat_share');
    expect(zerodhaKind(stock(GOLD_ETF, 'ZZGOLDBEES'))).toBe('gold_etf');
    expect(zerodhaKind(stock(SGB, 'SGBZZ00-GB'))).toBe('gold_bond');
  });

  it('names a fund by the category the page shows', () => {
    expect(zerodhaKind(fund('Equity'))).toBe('fund_equity');
    expect(zerodhaKind(fund(' debt '))).toBe('fund_debt');
    expect(zerodhaKind(fund('Gold'))).toBe('fund_gold');
  });

  it.each([
    ['an equity ETF', stock(GOLD_ETF, 'ZZNIFTYBEES')],
    ['a silver ETF', stock(GOLD_ETF, 'ZZSILVERGOLD')],
    ['a share in another series (an NCD)', stock(SHARE, 'ZZTESTCO-N1')],
    ['a gold bond symbol without the GB series', stock(SGB, 'SGBZZ00')],
    ['a gold bond series on a share ISIN', stock(SHARE, 'SGBZZ00-GB')],
    ['an unknown ISIN prefix', stock('USZZ0A010101', 'ZZTESTCO')],
    ['a symbol with a space', stock(SHARE, 'ZZ TEST')],
    ['an empty symbol', stock(SHARE, '')],
    ['a hybrid fund', fund('Hybrid')],
    ['a fund with no category', fund('')],
    ['a fund row with a share ISIN', fund('Equity', SHARE)],
  ])('cannot name %s, so the read is refused', (_name, row) => {
    expect(zerodhaKind(row)).toBeNull();
  });

  it('feeds the shared section check: a known row saves, a total off by a paisa refuses', () => {
    const lines: DematLine[] = [
      { account: '0042', isin: SHARE, kind: 'demat_share', units: '10', price: '123.45', value: '1,234.50' },
      { account: '0042', isin: GOLD_ETF, kind: 'gold_etf', units: '100', price: '60.12', value: '6,012.00' },
      { account: '0042', isin: FUND, kind: 'fund_equity', units: '12.345', price: '45.6789', value: '563.91' },
    ];
    const out = readDematSection(lines, '7,810.41');
    expect(out?.map((h) => [h.ref, h.kind, h.label])).toEqual([
      ['0042-INEZZ0A01010', 'demat_share', 'Share'],
      ['0042-INFZZ0A01019', 'gold_etf', 'Gold ETF'],
      ['0042-INFZZ0B01017', 'fund_equity', 'Equity fund'],
    ]);
    expect(() => cleanHoldings(out, 'holdings')).not.toThrow();
    expect(readDematSection(lines, '7,810.42')).toBeNull();
  });
});

describe('holdsClientId', () => {
  it('finds a client ID shape anywhere and lets the placeholder through', () => {
    expect(holdsClientId('Hi, ZZ4321')).toBe(true); // pf-made-up
    expect(holdsClientId('<div id="ZZX43210">')).toBe(true); // pf-made-up
    expect(holdsClientId('AA0000 and ZZ000000')).toBe(false);
    expect(holdsClientId('INE000000000 GOLDBEES NIFTY00 h2 col12')).toBe(false);
  });
});
