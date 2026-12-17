/**
 * Reads for the Day-wise page: every date that has an entry, and every
 * member's values on one date. Saving the person's own values for a day is
 * saveMyDayValues in lib/db/values.ts.
 *
 * Holdings come first, and every value is carried forward until it is
 * replaced, as family_daily_totals does. A category counts each of its
 * holdings at the latest value on or before the day when it has any, and its
 * latest category value on or before the day otherwise. So a category with
 * holdings never shows a saved category value. The day read marks such
 * categories as not editable, and saveMyDayValues refuses them, rather than
 * saving a number that would not show.
 */
import type { CategoryKey } from '@/lib/database.types';
import { isCategory } from '@/lib/categories';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';
import { isDate } from '@/lib/db/dates';

/**
 * Rows asked for per request. The project's API row cap may be lower, so a
 * read stops only on an empty page, never on a short one.
 */
const PAGE_SIZE = 1000;
/** A stop for a runaway read. */
const MAX_PAGES = 200;

/** Read every row a query gives, page by page. Fails closed rather than return part of it. */
async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  enough?: (rows: T[]) => boolean,
): Promise<DbResult<T[]>> {
  const rows: T[] = [];
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const { data, error } = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) return fail(toErrorCode(error));
    const batch = (data ?? []) as T[];
    if (batch.length === 0) return ok(rows);
    rows.push(...batch);
    if (enough?.(rows)) return ok(rows);
  }
  return fail('unknown');
}

type DateRow = { value_date: string };

export interface ValueDates {
  /** Distinct dates, newest first. */
  dates: string[];
  /** True when older dates exist. Ask again with before set to the last date. */
  more: boolean;
}

function distinctDates(rows: DateRow[]): string[] {
  return Array.from(new Set(rows.map((row) => row.value_date)));
}

/**
 * Dates that have a value for any of these members, newest first and without
 * repeats, one page at a time. Pass one member id for one member's dates, or
 * all the family's member ids for the family. RLS returns rows only for
 * members of the caller's own family. before gives the next, older page.
 */
export async function listValueDates(
  db: Db,
  memberIds: string[],
  options: { before?: string; maxDates?: number } = {},
): Promise<DbResult<ValueDates>> {
  const maxDates = options.maxDates ?? 60;
  if (options.before !== undefined && !isDate(options.before)) return fail('invalid');
  if (!Number.isInteger(maxDates) || maxDates < 1) return fail('invalid');
  if (memberIds.length === 0) return ok({ dates: [], more: false });
  // One extra date tells whether more exist.
  const want = maxDates + 1;
  const read = (table: 'category_values' | 'holding_values') =>
    readAll<DateRow>(
      (from, to) => {
        let query = db.from(table).select('value_date').in('member_id', memberIds);
        if (options.before) query = query.lt('value_date', options.before);
        return query.order('value_date', { ascending: false }).range(from, to);
      },
      (rows) => distinctDates(rows).length >= want,
    );
  try {
    const [stored, held] = await Promise.all([read('category_values'), read('holding_values')]);
    if (!stored.ok) return stored;
    if (!held.ok) return held;
    const merged = Array.from(new Set([...distinctDates(stored.value), ...distinctDates(held.value)]));
    merged.sort((x, y) => (x < y ? 1 : x > y ? -1 : 0));
    return ok({ dates: merged.slice(0, maxDates), more: merged.length > maxDates });
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** One member's value for one category on the day. */
export interface DayCategory {
  /** The saved category value, or null when there is none. */
  categoryPaise: number | null;
  /** The sum of the member's holding values in this category, or null when there are none. */
  holdingsPaise: number | null;
  /** What the app counts: the holdings when there are any, else the category value. */
  effectivePaise: number;
  /** False when holdings set the value. A category value would not show. */
  editable: boolean;
}

export interface DayMemberValues {
  memberId: string;
  categories: Partial<Record<CategoryKey, DayCategory>>;
}

interface CategoryRow {
  id: string;
  member_id: string;
  category: string;
  value_date: string;
  value_paise: number;
}

interface HoldingRow {
  id: string;
  holding_id: string;
  member_id: string;
  value_date: string;
  value_paise: number;
  holdings: { category?: string } | { category?: string }[] | null;
}

/**
 * Every value of these members as it stands on one date, by member and
 * category, with the holding totals beside the saved category values. Each
 * value is the latest one on or before the date. Members with nothing on or
 * before that day are left out.
 */
export async function readDayValues(
  db: Db,
  memberIds: string[],
  date: string,
): Promise<DbResult<DayMemberValues[]>> {
  if (!isDate(date)) return fail('invalid');
  if (memberIds.length === 0) return ok([]);
  try {
    const [stored, held] = await Promise.all([
      readAll<CategoryRow>((from, to) =>
        db
          .from('category_values')
          .select('id, member_id, category, value_date, value_paise')
          .in('member_id', memberIds)
          .lte('value_date', date)
          .order('id', { ascending: true })
          .range(from, to),
      ),
      readAll<HoldingRow>((from, to) =>
        db
          .from('holding_values')
          .select('id, holding_id, member_id, value_date, value_paise, holdings(category)')
          .in('member_id', memberIds)
          .lte('value_date', date)
          .order('id', { ascending: true })
          .range(from, to),
      ),
    ]);
    if (!stored.ok) return stored;
    if (!held.ok) return held;

    const byMember = new Map<string, Partial<Record<CategoryKey, DayCategory>>>();
    const slot = (memberId: string, category: CategoryKey): DayCategory => {
      const member = byMember.get(memberId) ?? {};
      byMember.set(memberId, member);
      const existing = member[category];
      if (existing) return existing;
      const fresh: DayCategory = { categoryPaise: null, holdingsPaise: null, effectivePaise: 0, editable: true };
      member[category] = fresh;
      return fresh;
    };

    const allowed = new Set(memberIds);
    // The latest row wins: per member and category, and per holding. Offset paging can repeat a
    // row when a write lands between pages, and a repeat is the same row, so it changes nothing.
    const latestCategory = new Map<string, CategoryRow>();
    for (const row of stored.value) {
      if (!allowed.has(row.member_id) || !isCategory(row.category)) continue;
      const key = `${row.member_id}|${row.category}`;
      const seen = latestCategory.get(key);
      if (!seen || row.value_date > seen.value_date) latestCategory.set(key, row);
    }
    for (const row of latestCategory.values()) slot(row.member_id, row.category as CategoryKey).categoryPaise = row.value_paise;
    const latestHolding = new Map<string, HoldingRow>();
    for (const row of held.value) {
      if (!allowed.has(row.member_id)) continue;
      const seen = latestHolding.get(row.holding_id);
      if (!seen || row.value_date > seen.value_date) latestHolding.set(row.holding_id, row);
    }
    for (const row of latestHolding.values()) {
      const holding = Array.isArray(row.holdings) ? row.holdings[0] : row.holdings;
      const category = holding?.category;
      if (!category || !isCategory(category)) continue;
      const entry = slot(row.member_id, category);
      entry.holdingsPaise = (entry.holdingsPaise ?? 0) + row.value_paise;
    }
    for (const categories of byMember.values()) {
      for (const entry of Object.values(categories)) {
        if (!entry) continue;
        entry.editable = entry.holdingsPaise === null;
        entry.effectivePaise = entry.holdingsPaise ?? entry.categoryPaise ?? 0;
      }
    }
    return ok(Array.from(byMember, ([memberId, categories]) => ({ memberId, categories })));
  } catch (error) {
    return fail(toErrorCode(error));
  }
}
