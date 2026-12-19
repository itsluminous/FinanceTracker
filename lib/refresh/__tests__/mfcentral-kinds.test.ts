/** MF Central's kind rule, refs and folio check, on made-up tags and names. */
import { folioLast4, groupRef, mfcentralKind, schemeRef } from '../adapters/mfcentral';

describe('MF Central scheme kinds', () => {
  it.each([
    ['EQUITY', 'Equity(G)', 'ZZ Sample Flexi Cap Fund - Direct Plan - Growth Option', 'fund_equity'],
    ['EQUITY', 'Equity(S)', 'ZZ Sample Technology Fund Direct Growth', 'fund_equity'],
    ['EQUITY', 'EQUITY', 'ZZ SAMPLE LARGE CAP FUND DIRECT GROWTH', 'fund_equity'],
    ['EQUITY', 'EQUITY FUND', 'ZZ Sample US Equity Index Fund Direct Growth', 'fund_equity'],
    ['EQUITY', 'Index Fund', 'ZZ Sample Nifty 50 Index Fund Direct Growth', 'fund_equity'],
    ['EQUITY', 'ELSS', 'ZZ Sample Tax Saver Fund Direct Growth', 'fund_equity'],
    ['EQUITY', 'Equity(S)', 'ZZ Sample Commodities Fund Direct Growth', 'fund_equity'],
    ['EQUITY', 'Arbitrage Fund', 'ZZ Sample Arbitrage Fund Direct Growth', 'fund_debt'],
    ['DEBT', 'Arbitrage Fund', 'ZZ Sample Arbitrage Fund Direct Growth', 'fund_debt'],
    ['DEBT', 'Ultra Liquid', 'ZZ Sample Ultra Short Duration Fund Direct Growth', 'fund_debt'],
    ['DEBT', 'Bond', 'ZZ Sample Corporate Bond Fund Direct Growth', 'fund_debt'],
    ['DEBT', 'STP', 'ZZ Sample Short Term Fund - Direct Plan - Growth Option', 'fund_debt'],
    ['LIQUID', 'LIQUID', 'ZZ Sample Liquid Fund Direct Growth', 'fund_debt'],
    ['CASH', 'Cash', 'ZZ Sample Overnight Fund Direct Growth', 'fund_debt'],
    ['DEBT', 'DEBT', 'ZZ Sample Nifty SDL Apr 2030 Index Fund Direct Growth', 'fund_debt'],
    // The payout option spelt out is not an income fund.
    ['EQUITY', 'Equity(G)', 'ZZ Sample Flexi Cap Fund - Direct Plan - Income Distribution cum Capital Withdrawal', 'fund_equity'],
    ['DEBT', 'DEBT', 'ZZ Sample Medium Duration Fund - Income Distribution cum Capital Withdrawal Option', 'fund_debt'],
    ['EQUITY', 'Equity(S)', 'ZZ Sample Focused Fund - Regular Plan - Income Distribution-cum-Capital Withdrawal', 'fund_equity'],
  ] as const)('%s, %s, %s is %s', (a, s, n, kind) => {
    expect(mfcentralKind(a, s, n)).toBe(kind);
  });

  it.each([
    // The name says what the tags do not.
    ['EQUITY', 'Equity(G)', 'ZZ Sample Liquid Fund Direct Growth'],
    ['EQUITY', 'Equity(G)', 'ZZ Sample Income Fund Direct Growth'],
    ['EQUITY', 'Equity(G)', 'ZZ Sample Arbitrage Fund Direct Growth'],
    ['EQUITY', 'Arbitrage Fund', 'ZZ Sample Flexi Cap Fund Direct Growth'],
    ['DEBT', 'DEBT', 'ZZ Sample Midcap Equity Fund Direct Growth'],
    // Kinds no list here places: gold, silver, hybrid, a fund of funds, a solution oriented scheme.
    ['EQUITY', 'Equity(G)', 'ZZ Sample Gold Fund Direct Growth'],
    ['EQUITY', 'Equity(S)', 'ZZ Sample Silver ETF FoF Direct Growth'],
    ['EQUITY', 'Equity(G)', 'ZZ Sample Balanced Advantage Fund Direct Growth'],
    ['EQUITY', 'Equity(G)', 'ZZ Sample Multi Asset Allocation Fund Direct Growth'],
    ['EQUITY', 'Equity(G)', 'ZZ Sample Equity Savings Fund Direct Growth'],
    ['DEBT', 'DEBT', 'ZZ Sample Retirement Fund Direct Growth'],
    ['EQUITY', 'EQUITY FUND', 'ZZ Sample Global Fund of Funds Direct Growth'],
    // Tags it does not know.
    ['HYBRID', 'Hybrid', 'ZZ Sample Aggressive Fund Direct Growth'],
    ['GOLD', 'Gold', 'ZZ Sample Precious Fund Direct Growth'],
    ['EQUITY', 'Sample', 'ZZ Sample Flexi Cap Fund Direct Growth'],
    ['', '', 'ZZ Sample Flexi Cap Fund Direct Growth'],
    ['EQUITY', 'Equity(G)', '0000'],
  ] as const)('%s, %s, %s is refused', (a, s, n) => {
    expect(mfcentralKind(a, s, n)).toBeNull();
  });
});

describe('MF Central refs', () => {
  it('keys a fund house by its name, folded, and nothing else', () => {
    expect(groupRef('ZZ Alpha Mutual Fund')).toMatch(/^g[0-9a-f]{13}$/);
    expect(groupRef('ZZ  Alpha mutual fund ')).toBe(groupRef('ZZ Alpha Mutual Fund'));
    expect(groupRef('ZZ Beta Mutual Fund')).not.toBe(groupRef('ZZ Alpha Mutual Fund'));
  });

  it('keys a scheme by its list, folio and name, and fits the engine\'s ref shape', () => {
    const r = schemeRef('soa', '1234', 'ZZ Sample Fund Direct Growth');
    expect(r).toMatch(/^s1234-[0-9a-f]{13}$/);
    expect(schemeRef('demat', '1234', 'ZZ Sample Fund Direct Growth')).toMatch(/^d1234-/);
    expect(schemeRef('soa', '5678', 'ZZ Sample Fund Direct Growth')).not.toBe(r);
    expect(r.length).toBeLessThanOrEqual(40);
  });

  it.each([
    ['0000001234', '1234'],
    ['00001234', '1234'],
    [' 1234 ', '1234'],
  ])('folio %s keeps %s', (raw, last4) => {
    expect(folioLast4(raw)).toBe(last4);
  });

  it.each(['', '123', 'All Folios', '0000001234/00', 'XXXXXX1234', '0'.repeat(21)])('folio %s is refused', (raw) => {
    expect(folioLast4(raw)).toBeNull();
  });
});
