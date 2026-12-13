import { describe, expect, it } from 'vitest';
import { listValueDates, localToday, readDayValues, saveMyDayValues } from '@/lib/db/day-values';
import { membershipRow, recordingDb } from './recording-db';

const ME = 'user-me';
const dates = (...values: string[]) => values.map((value_date) => ({ value_date }));

describe('listValueDates', () => {
  it('merges category and holding dates, newest first, with no repeats', async () => {
    const { db, queries } = recordingDb([
      { data: dates('2026-12-01', '2026-11-01', '2026-11-01'), error: null },
      { data: dates('2026-12-13', '2026-12-01'), error: null },
    ]);
    expect(await listValueDates(db, ['m-1', 'm-2'])).toEqual({ ok: true, value: ['2026-12-13', '2026-12-01', '2026-11-01'] });
    expect(queries.map((q) => q.table).sort()).toEqual(['category_values', 'holding_values']);
    for (const q of queries) {
      expect(q.filters).toEqual(
        expect.arrayContaining([
          ['in', 'member_id', ['m-1', 'm-2']],
          ['order', 'value_date', { ascending: false }],
          ['range', 0, 999],
        ]),
      );
    }
  });

  it('reads every page, so a long history is not cut at 1000 rows', async () => {
    const full = Array.from({ length: 1000 }, () => ({ value_date: "2026-01-01" }));
    full[0] = { value_date: '2026-06-30' };
    const { db, queries } = recordingDb([
      { data: full, error: null },
      { data: [], error: null },
      { data: dates('2025-03-01'), error: null },
    ]);
    expect(await listValueDates(db, ['m-1'])).toEqual({ ok: true, value: ['2026-06-30', '2026-01-01', '2025-03-01'] });
    const second = queries.find((q) => q.filters.some((f) => f[0] === 'range' && f[1] === 1000));
    expect(second?.table).toBe('category_values');
  });

  it('fails instead of showing a partial list when a read fails', async () => {
    const { db } = recordingDb([
      { data: dates('2026-12-01'), error: null },
      { data: null, error: { code: '500', message: 'boom' } },
    ]);
    expect((await listValueDates(db, ['m-1'])).ok).toBe(false);
  });

  it('asks nothing for no members', async () => {
    const { db, queries } = recordingDb();
    expect(await listValueDates(db, [])).toEqual({ ok: true, value: [] });
    expect(queries).toHaveLength(0);
  });
});

describe('readDayValues', () => {
  it('reads one date for every member, with holding totals beside the category values', async () => {
    const { db, queries } = recordingDb([
      {
        data: [
          { member_id: 'm-1', category: 'ppf', value_paise: 50000 },
          { member_id: 'm-1', category: 'epf', value_paise: 70000 },
          { member_id: 'm-2', category: 'bank_balance', value_paise: 1000 },
        ],
        error: null,
      },
      {
        data: [
          { member_id: 'm-1', value_paise: 30000, holdings: { category: 'epf' } },
          { member_id: 'm-1', value_paise: 5000, holdings: [{ category: 'epf' }] },
          { member_id: 'm-2', value_paise: 900, holdings: { category: 'nps' } },
        ],
        error: null,
      },
    ]);
    const result = await readDayValues(db, ['m-1', 'm-2'], '2026-11-30');
    expect(result).toEqual({
      ok: true,
      value: [
        {
          memberId: 'm-1',
          categories: {
            ppf: { categoryPaise: 50000, holdingsPaise: null, effectivePaise: 50000, editable: true },
            epf: { categoryPaise: 70000, holdingsPaise: 35000, effectivePaise: 35000, editable: false },
          },
        },
        {
          memberId: 'm-2',
          categories: {
            bank_balance: { categoryPaise: 1000, holdingsPaise: null, effectivePaise: 1000, editable: true },
            nps: { categoryPaise: null, holdingsPaise: 900, effectivePaise: 900, editable: false },
          },
        },
      ],
    });
    for (const q of queries) {
      expect(q.filters).toEqual(expect.arrayContaining([['eq', 'value_date', '2026-11-30'], ['in', 'member_id', ['m-1', 'm-2']]]));
    }
  });

  it('drops rows for members it did not ask for', async () => {
    const { db } = recordingDb([
      { data: [{ member_id: 'stranger', category: 'ppf', value_paise: 1 }], error: null },
      { data: [], error: null },
    ]);
    expect(await readDayValues(db, ['m-1'], '2026-11-30')).toEqual({ ok: true, value: [] });
  });

  it('refuses a bad date before any call', async () => {
    const { db, queries } = recordingDb();
    expect(await readDayValues(db, ['m-1'], '2026-02-30')).toEqual({ ok: false, error: 'invalid' });
    expect(queries).toHaveLength(0);
  });
});

describe('saveMyDayValues', () => {
  it('saves the caller own values for a past date through save_category_values', async () => {
    const { db, rpcs } = recordingDb([
      { data: [membershipRow({ id: 'm-mine', userId: ME })], error: null },
      { data: [], error: null },
      { data: [], error: null },
      { data: [membershipRow({ id: 'm-mine', userId: ME })], error: null },
      { data: 1, error: null },
    ]);
    expect(await saveMyDayValues(db, ME, '2025-04-01', { ppf: 120000 }, '2026-12-13')).toEqual({ ok: true, value: 1 });
    expect(rpcs).toEqual([
      { name: 'save_category_values', args: { p_member: 'm-mine', p_date: '2025-04-01', p_values: { ppf: 120000 }, p_source: 'manual' } },
    ]);
  });

  it('refuses a category that holdings set on that day', async () => {
    const { db, rpcs } = recordingDb([
      { data: [membershipRow({ id: 'm-mine', userId: ME })], error: null },
      { data: [], error: null },
      { data: [{ member_id: 'm-mine', value_paise: 500, holdings: { category: 'epf' } }], error: null },
    ]);
    expect(await saveMyDayValues(db, ME, '2025-04-01', { epf: 100 }, '2026-12-13')).toEqual({ ok: false, error: 'not_allowed' });
    expect(rpcs).toHaveLength(0);
  });

  it('refuses a future date and a bad date before any call', async () => {
    const { db, queries, rpcs } = recordingDb();
    expect(await saveMyDayValues(db, ME, '2026-12-14', { ppf: 1 }, '2026-12-13')).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyDayValues(db, ME, '2026-13-01', { ppf: 1 }, '2026-12-13')).toEqual({ ok: false, error: 'invalid' });
    expect(queries).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it('has no way to name another member', () => {
    // (db, userId, date, values, today?): the member comes from the caller's own membership.
    expect(saveMyDayValues.length).toBe(4);
  });

  it('builds today from the local calendar date', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
