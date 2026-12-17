import { describe, expect, it } from 'vitest';
import { listValueDates, readDayValues } from '@/lib/db/day-values';
import { localToday, saveMyDayValues } from '@/lib/db/values';
import { membershipRow, recordingDb } from './recording-db';

const ME = 'user-me';
const dates = (...values: string[]) => values.map((value_date) => ({ value_date }));

const EMPTY = { data: [], error: null };

describe('listValueDates', () => {
  it('merges category and holding dates, newest first, with no repeats', async () => {
    const { db, queries } = recordingDb([
      { data: dates('2026-12-01', '2026-11-01', '2026-11-01'), error: null },
      { data: dates('2026-12-13', '2026-12-01'), error: null },
      EMPTY,
      EMPTY,
    ]);
    expect(await listValueDates(db, ['m-1', 'm-2'])).toEqual({
      ok: true,
      value: { dates: ['2026-12-13', '2026-12-01', '2026-11-01'], more: false },
    });
    expect(new Set(queries.map((q) => q.table))).toEqual(new Set(['category_values', 'holding_values']));
    expect(queries[0].filters).toEqual(
      expect.arrayContaining([
        ['in', 'member_id', ['m-1', 'm-2']],
        ['order', 'value_date', { ascending: false }],
        ['range', 0, 999],
      ]),
    );
  });

  it('keeps reading after a short page, so a lower row cap does not cut the list', async () => {
    const { db, queries } = recordingDb([
      { data: dates('2026-06-30', '2026-06-29'), error: null },
      EMPTY,
      { data: dates('2025-03-01'), error: null },
      EMPTY,
    ]);
    expect(await listValueDates(db, ['m-1'])).toEqual({
      ok: true,
      value: { dates: ['2026-06-30', '2026-06-29', '2025-03-01'], more: false },
    });
    expect(queries.some((q) => q.table === 'category_values' && q.filters.some((f) => f[0] === 'range' && f[1] === 2))).toBe(true);
  });

  it('stops at the page size and says more exist, then pages with before', async () => {
    const { db, queries } = recordingDb([
      { data: dates('2026-12-13', '2026-12-12', '2026-12-11'), error: null },
      EMPTY,
    ]);
    expect(await listValueDates(db, ['m-1'], { maxDates: 2 })).toEqual({
      ok: true,
      value: { dates: ['2026-12-13', '2026-12-12'], more: true },
    });
    expect(queries).toHaveLength(2);
    const next = recordingDb([EMPTY, EMPTY]);
    await listValueDates(next.db, ['m-1'], { before: '2026-12-12', maxDates: 2 });
    expect(next.queries[0].filters).toEqual(expect.arrayContaining([['lt', 'value_date', '2026-12-12']]));
  });

  it('fails instead of showing a partial list when a read fails', async () => {
    const { db } = recordingDb([
      { data: dates('2026-12-01'), error: null },
      { data: null, error: { code: '500', message: 'boom' } },
      EMPTY,
    ]);
    expect((await listValueDates(db, ['m-1'])).ok).toBe(false);
  });

  it('asks nothing for no members or a bad before date', async () => {
    const { db, queries } = recordingDb();
    expect(await listValueDates(db, [])).toEqual({ ok: true, value: { dates: [], more: false } });
    expect(await listValueDates(db, ['m-1'], { before: '2026-02-30' })).toEqual({ ok: false, error: 'invalid' });
    expect(queries).toHaveLength(0);
  });
});

describe('readDayValues', () => {
  it('reads each member as of one date, with holding totals beside the category values, each holding once', async () => {
    const { db, queries } = recordingDb([
      {
        data: [
          { id: 'c-1', member_id: 'm-1', category: 'ppf', value_date: '2026-11-30', value_paise: 50000 },
          { id: 'c-2', member_id: 'm-1', category: 'epf', value_date: '2026-11-30', value_paise: 70000 },
          { id: 'c-3', member_id: 'm-2', category: 'bank_balance', value_date: '2026-11-30', value_paise: 1000 },
        ],
        error: null,
      },
      {
        data: [
          { id: 'v-1', holding_id: 'h-1', member_id: 'm-1', value_date: '2026-11-30', value_paise: 30000, holdings: { category: 'epf' } },
          { id: 'v-1', holding_id: 'h-1', member_id: 'm-1', value_date: '2026-11-30', value_paise: 30000, holdings: { category: 'epf' } },
          { id: 'v-2', holding_id: 'h-2', member_id: 'm-1', value_date: '2026-11-30', value_paise: 5000, holdings: [{ category: 'epf' }] },
          { id: 'v-3', holding_id: 'h-3', member_id: 'm-2', value_date: '2026-11-30', value_paise: 900, holdings: { category: 'nps' } },
        ],
        error: null,
      },
      EMPTY,
      EMPTY,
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
      expect(q.filters).toEqual(expect.arrayContaining([['lte', 'value_date', '2026-11-30'], ['in', 'member_id', ['m-1', 'm-2']]]));
    }
  });

  it('carries each value forward: the latest on or before the date wins, per category and per holding', async () => {
    const { db } = recordingDb([
      {
        data: [
          { id: 'c-1', member_id: 'm-1', category: 'ppf', value_date: '2026-11-01', value_paise: 100 },
          { id: 'c-2', member_id: 'm-1', category: 'ppf', value_date: '2026-11-20', value_paise: 0 },
          { id: 'c-3', member_id: 'm-1', category: 'epf', value_date: '2026-10-01', value_paise: 700 },
        ],
        error: null,
      },
      {
        data: [
          { id: 'v-1', holding_id: 'h-1', member_id: 'm-1', value_date: '2026-11-25', value_paise: 4750, holdings: { category: 'bank_balance' } },
          { id: 'v-2', holding_id: 'h-1', member_id: 'm-1', value_date: '2026-11-02', value_paise: 4500, holdings: { category: 'bank_balance' } },
          { id: 'v-3', holding_id: 'h-2', member_id: 'm-1', value_date: '2026-11-05', value_paise: 1000, holdings: { category: 'bank_balance' } },
        ],
        error: null,
      },
      EMPTY,
      EMPTY,
    ]);
    expect(await readDayValues(db, ['m-1'], '2026-11-30')).toEqual({
      ok: true,
      value: [
        {
          memberId: 'm-1',
          categories: {
            ppf: { categoryPaise: 0, holdingsPaise: null, effectivePaise: 0, editable: true },
            epf: { categoryPaise: 700, holdingsPaise: null, effectivePaise: 700, editable: true },
            bank_balance: { categoryPaise: null, holdingsPaise: 5750, effectivePaise: 5750, editable: false },
          },
        },
      ],
    });
  });

  it('drops rows for members it did not ask for', async () => {
    const { db } = recordingDb([
      { data: [{ id: 'c-9', member_id: 'stranger', category: 'ppf', value_date: '2026-11-30', value_paise: 1 }], error: null },
      EMPTY,
      EMPTY,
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
      EMPTY,
      EMPTY,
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
      EMPTY,
      { data: [{ id: 'h-9', member_id: 'm-mine', value_paise: 500, holdings: { category: 'epf' } }], error: null },
      EMPTY,
    ]);
    expect(await saveMyDayValues(db, ME, '2025-04-01', { epf: 100 }, '2026-12-13')).toEqual({ ok: false, error: 'not_allowed' });
    expect(rpcs).toHaveLength(0);
  });

  it('refuses a future date, a bad date and bad amounts before any call', async () => {
    const { db, queries, rpcs } = recordingDb();
    expect(await saveMyDayValues(db, ME, '2026-12-14', { ppf: 1 }, '2026-12-13')).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyDayValues(db, ME, '2025-01-01', { ppf: 1.5 }, '2026-12-13')).toEqual({ ok: false, error: 'invalid' });
    expect(await saveMyDayValues(db, ME, '2026-13-01', { ppf: 1 }, '2026-12-13')).toEqual({ ok: false, error: 'invalid' });
    expect(queries).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it('takes the member from the caller own membership row, not from an argument', async () => {
    const { db, queries, rpcs } = recordingDb([
      { data: [membershipRow({ id: 'm-mine', userId: ME })], error: null },
      EMPTY,
      EMPTY,
      { data: 1, error: null },
    ]);
    await saveMyDayValues(db, ME, '2025-04-01', { ppf: 1 }, '2026-12-13');
    expect(queries[0]).toMatchObject({ table: 'family_members' });
    expect(queries[0].filters).toEqual(expect.arrayContaining([['eq', 'user_id', ME]]));
    expect(rpcs[0].args.p_member).toBe('m-mine');
  });

  it('builds today from the local calendar date', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
