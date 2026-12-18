/** Groww's kind rules and refs, on made-up names in the forms Groww shows them. */
import { growwFundKind, growwStockKind, nameRef } from '../adapters/groww';
import { CLOSED_WHEN_ABSENT, HOLDING_KINDS, TARGET_HOLDING_KINDS } from '../types';

describe('Groww stock kinds', () => {
  it.each([
    ['ZZ Testco', 'demat_share'],
    ['ZZ Sample Industries Ltd', 'demat_share'],
    ['ZZ Bank of Somewhere', 'demat_share'],
    ['ZZ Gold ETF', 'gold_etf'],
    ['ZZGOLDBEES', 'gold_etf'],
    ['ZZ Silver ETF', 'silver_etf'],
    ['ZZSILVERBEES', 'silver_etf'],
    ['ZZ ETF Nifty 50 BeES', 'fund_equity'],
    ['ZZNIFTYBEES', 'fund_equity'],
    ['ZZ Nifty Bank ETF', 'fund_equity'],
    ['ZZ Sensex ETF', 'fund_equity'],
    ['ZZ Nifty Next 50 ETF', 'fund_equity'],
  ] as const)('%s is %s', (name, kind) => {
    expect(growwStockKind(name)).toBe(kind);
  });

  it.each([
    'ZZ Liquid BeES',
    'ZZ Nasdaq 100 ETF',
    'ZZ Bharat Bond ETF April 2030',
    'ZZ Gold and Silver ETF',
    'ZZ Momentum Hang Seng ETF',
    'ZZ Sample ETF',
    'ZZ Sample REIT',
    'ZZ Infra InvIT',
    'ZZ Sample Trust',
    'ZZ Sample NCD 2028',
    'ZZ Sample Partly Paid',
    'ZZ Sample Rights',
    'SGB ZZ 2031 Sovereign Gold Bond',
    'ZZ Silver Coins Ltd',
    '0000',
    '',
  ])('%s is refused', (name) => {
    expect(growwStockKind(name)).toBeNull();
  });
});

describe('Groww fund kinds', () => {
  it.each([
    ['ZZ Sample Flexi Cap Fund Direct Growth', 'fund_equity'],
    ['ZZ Large Cap Fund Direct Plan Growth', 'fund_equity'],
    ['ZZ Example ELSS Tax Saver Fund Direct Growth', 'fund_equity'],
    ['ZZ Demo Nifty 50 Index Fund Direct Growth', 'fund_equity'],
    ['ZZ Small Cap Fund Direct Growth', 'fund_equity'],
    ['ZZ Test Arbitrage Fund Direct Growth', 'fund_debt'],
    ['ZZ Liquid Fund Direct Growth', 'fund_debt'],
    ['ZZ Banking & PSU Debt Fund Direct Growth', 'fund_debt'],
    ['ZZ Corporate Bond Fund Direct Growth', 'fund_debt'],
    ['ZZ Gilt Fund Direct Growth', 'fund_debt'],
    ['ZZ Sample Gold Fund Direct Growth', 'fund_gold'],
    ['ZZ Gold ETF FoF Direct Growth', 'fund_gold'],
  ] as const)('%s is %s', (name, kind) => {
    expect(growwFundKind(name)).toBe(kind);
  });

  it.each([
    'ZZ Balanced Advantage Fund Direct Growth',
    'ZZ Aggressive Hybrid Fund Direct Growth',
    'ZZ Multi Asset Allocation Fund Direct Growth',
    'ZZ Equity Savings Fund Direct Growth',
    'ZZ Silver ETF FoF Direct Growth',
    'ZZ Nasdaq 100 FoF Direct Growth',
    'ZZ US Equity Fund Direct Growth',
    'ZZ Global Innovation Fund Direct Growth',
    'ZZ Retirement Fund Direct Growth',
    'ZZ Gold and Silver Fund Direct Growth',
    'ZZ Sample Fund Direct Growth',
    '',
  ])('%s is refused', (name) => {
    expect(growwFundKind(name)).toBeNull();
  });
});

describe('Groww refs and the silver kind', () => {
  it('gives each name one stable, value-free ref per part, the same for spacing and case', () => {
    const a = nameRef('stocks', 'ZZ Testco');
    expect(a).toMatch(/^s-[0-9a-f]{14}$/);
    expect(nameRef('stocks', '  zz   TESTCO ')).toBe(a);
    expect(nameRef('funds', 'ZZ Testco')).toMatch(/^f-[0-9a-f]{14}$/);
    expect(nameRef('funds', 'ZZ Testco').slice(2)).toBe(a.slice(2));
    expect(nameRef('stocks', 'ZZ Testco Ltd')).not.toBe(a);
  });

  it('saves a silver ETF with gold, closes it when a read no longer shows it, and reads it as a holding', () => {
    expect(HOLDING_KINDS.silver_etf).toBe('gold_etfs_funds');
    expect(CLOSED_WHEN_ABSENT).toContain('silver_etf');
    expect(TARGET_HOLDING_KINDS.holdings).toContain('silver_etf');
  });
});
