/** Groww's kind rules, refs and security prompt, on made-up names and pages. */
import * as fs from 'fs';
import * as path from 'path';
import { growwAdapter, growwFundKind, growwStockKind, nameRef } from '../adapters/groww';
import { parsePage } from '../testing/fixture-harness';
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
    ['ZZ Gold Jewellers Ltd', 'demat_share'],
    ['ZZ Silver Coins Ltd', 'demat_share'],
    ['ZZ Bondworks Engineering', 'demat_share'],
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
    'SGBZZ28V',
    '7.26% GS 2033',
    '7.75% ZZ SDL 2034',
    'ZZLIQUIDCASE',
    'ZZNIFTY',
    'ZZMAFANG',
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
    ['ZZ Banking & PSU Fund Direct Growth', 'fund_debt'],
    ['ZZ Arbitrage Equity Fund Direct Growth', 'fund_debt'],
    // Indian sector and theme funds whose names carry no equity word (emulator run of 2026-12-26).
    ['ZZ Sample FMCG Direct Growth', 'fund_equity'],
    ['ZZ Defence Fund Direct Growth', 'fund_equity'],
    ['ZZ Build India Fund Direct Growth', 'fund_equity'],
    // kupraki, 2026-12-26 22:07: a commodities fund (Indian commodity company shares) and a US S&P 500
    // index fund are saved as equity funds.
    ['ZZ Sample Commodities Fund Direct Growth', 'fund_equity'],
    ['ZZ S&P 500 Index Fund Direct Growth', 'fund_equity'],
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
    'ZZ Equity & Debt Fund Direct Growth',
    'ZZ Equity Income Fund Direct Growth',
    'ZZ CRISIL-IBX AAA Financial Services Index Sep 2027 Fund',
    'ZZ MSCI EAFE Top 100 Select Index Fund',
    'ZZ ASEAN Equity Off-shore Fund',
    // Only the S&P 500 was decided: another S&P index stays refused.
    'ZZ S&P MidCap 400 Index Fund',
    'ZZ World Gold Fund of Fund',
    'ZZ Equity FoF Direct Growth',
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

describe('Groww security prompt', () => {
  const fixture = (f: string) => fs.readFileSync(path.join(__dirname, '../__fixtures__/groww/mobile', f), 'utf8');
  const view = (url: string, html: string) => growwAdapter.classify(parsePage(url, html)).view;

  it('is read from what a signed-out page shows, never from a script or a signed-in page', () => {
    expect(view('https://groww.in/login', fixture('security.html'))).toBe('security_prompt');
    const banner = fixture('explore.html').replace('Most bought on Groww', 'Beware of suspicious calls');
    expect(view('https://groww.in/stocks/user/explore', banner)).toBe('home');
    const script = fixture('login.html').replace('</body>', '<script>var t="unusual activity";</script></body>');
    expect(view('https://groww.in/login', script)).toBe('login');
  });
});
