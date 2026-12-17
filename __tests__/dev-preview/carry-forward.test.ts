/**
 * The carry-forward rule the dev preview shares with family_daily_totals.
 * The first case is the phase 3 plan falsifier turned around: a later day
 * that reads only the bank no longer shrinks the member's total on Home.
 */
import { carryForward } from '@/lib/dev-preview/carry-forward';
import type { CategoryKey } from '@/lib/database.types';
import { groupByMember, latestTotal } from '@/lib/home-data';

const toHome = (rows: ReturnType<typeof carryForward>) =>
  rows.map((r) => ({ memberId: r.member_id, date: r.value_date, category: r.category as CategoryKey, valuePaise: r.value_paise }));

describe('carryForward', () => {
  it('keeps the other categories when a later day saves only the bank', () => {
    const rows = carryForward(
      [
        { member_id: 'm1', value_date: '2026-11-01', category: 'bank_balance', value_paise: 100_000_00 },
        { member_id: 'm1', value_date: '2026-11-01', category: 'real_estate', value_paise: 5_000_000_00 },
        { member_id: 'm1', value_date: '2026-11-01', category: 'epf', value_paise: 300_000_00 },
      ],
      [{ holding_id: 'h1', member_id: 'm1', category: 'bank_balance', value_date: '2026-12-01', value_paise: 120_000_00 }],
    );
    expect(latestTotal(groupByMember(toHome(rows)), 'm1')).toBe(120_000_00 + 5_000_000_00 + 300_000_00);
  });

  it('sums each holding at its own latest date, so one typed account does not hide another', () => {
    const rows = carryForward(
      [],
      [
        { holding_id: 'icici', member_id: 'm1', category: 'bank_balance', value_date: '2026-12-02', value_paise: 45_000_00 },
        { holding_id: 'sbi', member_id: 'm1', category: 'bank_balance', value_date: '2026-12-05', value_paise: 10_000_00 },
        { holding_id: 'icici', member_id: 'm1', category: 'bank_balance', value_date: '2026-12-09', value_paise: 47_500_00 },
      ],
    );
    expect(rows.filter((r) => r.value_date === '2026-12-05')).toEqual([
      { member_id: 'm1', value_date: '2026-12-05', category: 'bank_balance', value_paise: 55_000_00 },
    ]);
    expect(rows.filter((r) => r.value_date === '2026-12-09')).toEqual([
      { member_id: 'm1', value_date: '2026-12-09', category: 'bank_balance', value_paise: 57_500_00 },
    ]);
  });

  it('keeps a cleared category at 0 instead of bringing the old value back', () => {
    const rows = carryForward(
      [
        { member_id: 'm1', value_date: '2026-11-01', category: 'ppf', value_paise: 9_00 },
        { member_id: 'm1', value_date: '2026-11-05', category: 'ppf', value_paise: 0 },
        { member_id: 'm1', value_date: '2026-11-09', category: 'epf', value_paise: 1_00 },
      ],
      [],
    );
    expect(rows.find((r) => r.value_date === '2026-11-09' && r.category === 'ppf')?.value_paise).toBe(0);
  });

  it('lets holdings replace a category value from the day they start, not before', () => {
    const rows = carryForward(
      [{ member_id: 'm1', value_date: '2026-11-01', category: 'bank_balance', value_paise: 70_00 }],
      [{ holding_id: 'h1', member_id: 'm1', category: 'bank_balance', value_date: '2026-11-10', value_paise: 30_00 }],
    );
    expect(rows).toEqual([
      { member_id: 'm1', value_date: '2026-11-01', category: 'bank_balance', value_paise: 70_00 },
      { member_id: 'm1', value_date: '2026-11-10', category: 'bank_balance', value_paise: 30_00 },
    ]);
  });

  it('returns only days in the range, but carries values saved before it', () => {
    const rows = carryForward(
      [
        { member_id: 'm1', value_date: '2026-10-01', category: 'epf', value_paise: 5_00 },
        { member_id: 'm1', value_date: '2026-11-01', category: 'ppf', value_paise: 7_00 },
      ],
      [],
      { from: '2026-10-15' },
    );
    expect(rows.map((r) => `${r.value_date} ${r.category} ${r.value_paise}`).sort()).toEqual(['2026-11-01 epf 500', '2026-11-01 ppf 700']);
  });

  it('keeps members apart', () => {
    const rows = carryForward(
      [
        { member_id: 'm1', value_date: '2026-11-01', category: 'epf', value_paise: 5_00 },
        { member_id: 'm2', value_date: '2026-11-02', category: 'ppf', value_paise: 7_00 },
      ],
      [],
    );
    expect(rows).toHaveLength(2);
  });
});
