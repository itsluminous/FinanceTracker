import type { CategoryKey, ValueSource } from '@/lib/database.types';
import { isCategory } from '@/lib/categories';
import { getMyMembership } from '@/lib/db/families';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';
import { isDate, localToday } from '@/lib/db/dates';
import { readDayValues } from '@/lib/db/day-values';

export { isDate, localToday };

/** One amount in whole paise for one member, day and category. */
export interface CategoryValue {
  memberId: string;
  date: string;
  category: CategoryKey;
  valuePaise: number;
}

export interface StoredCategoryValue extends CategoryValue {
  source: ValueSource;
}

/** Amounts for one day, by category, in whole paise. 0 removes that category for the day. */
export type DayValues = Partial<Record<CategoryKey, number>>;

/** True for an amount the RPC accepts: a safe whole number of paise. */
export function isPaise(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * Save the caller's OWN values for one day (RPC save_category_values). There
 * is no member parameter on purpose: the member is the caller's own active
 * membership, looked up from their user id. Nobody saves values for someone
 * else, and the RPC checks the same thing in the database.
 */
export async function saveMyCategoryValues(
  db: Db,
  userId: string,
  date: string,
  values: DayValues,
): Promise<DbResult<number>> {
  if (!isDate(date) || !isValidDayValues(values)) return fail('invalid');
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return fail('not_found');
  const memberId = mine.value.memberId;
  return saveForOwnMember(db, memberId, date, values);
}

/** True for 1 to 20 known categories, each a whole number of paise. */
export function isValidDayValues(values: DayValues): boolean {
  const entries = Object.entries(values);
  if (entries.length === 0 || entries.length > 20) return false;
  return entries.every(([key, value]) => isCategory(key) && isPaise(value));
}

/**
 * The RPC call itself. Not exported: memberId is always the caller's own
 * membership, read from their user id by the two save functions here. The
 * RPC refuses any other member too.
 */
async function saveForOwnMember(
  db: Db,
  memberId: string,
  date: string,
  values: DayValues,
): Promise<DbResult<number>> {
  try {
    const { data, error } = await db.rpc('save_category_values', {
      p_member: memberId,
      p_date: date,
      p_values: Object.fromEntries(Object.entries(values)),
      p_source: 'manual',
    });
    if (error) return fail(toErrorCode(error));
    return typeof data === 'number' ? ok(data) : fail('unknown');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** The caller's own values on their latest saved day, to pre-fill the entry form. Null when they have none. */
export async function readMyLatestValues(
  db: Db,
  userId: string,
): Promise<DbResult<{ date: string; values: DayValues } | null>> {
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return ok(null);
  const memberId = mine.value.memberId;
  try {
    const latest = await db
      .from('category_values')
      .select('value_date')
      .eq('member_id', memberId)
      .order('value_date', { ascending: false })
      .limit(1);
    if (latest.error) return fail(toErrorCode(latest.error));
    const date = latest.data?.[0]?.value_date;
    if (!date) return ok(null);
    const day = await db
      .from('category_values')
      .select('category, value_paise, member_id, value_date')
      .eq('member_id', memberId)
      .eq('value_date', date);
    if (day.error) return fail(toErrorCode(day.error));
    const values: DayValues = {};
    for (const row of day.data ?? []) {
      if (row.member_id === memberId && row.value_date === date && isCategory(row.category)) {
        values[row.category] = row.value_paise;
      }
    }
    return ok({ date, values });
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/**
 * Stored category values of some members over a date range. RLS returns rows
 * only for members of the caller's own family. Use familyDailyTotals for
 * charts: it also counts holdings.
 */
export async function readCategoryValues(
  db: Db,
  memberIds: string[],
  from: string,
  to: string,
): Promise<DbResult<StoredCategoryValue[]>> {
  if (memberIds.length === 0) return ok([]);
  if (!isDate(from) || !isDate(to) || from > to) return fail('invalid');
  try {
    const { data, error } = await db
      .from('category_values')
      .select('member_id, value_date, category, value_paise, source')
      .in('member_id', memberIds)
      .gte('value_date', from)
      .lte('value_date', to)
      .order('value_date', { ascending: true });
    if (error) return fail(toErrorCode(error));
    return ok(
      (data ?? []).map((row) => ({
        memberId: row.member_id,
        date: row.value_date,
        category: row.category,
        valuePaise: row.value_paise,
        source: row.source,
      })),
    );
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/**
 * Per member, day and category for one family (RPC family_daily_totals). A
 * category's value is the sum of its holdings that day when it has any, else
 * its category value. memberIds null means every member. The home page sums
 * the ticked members itself.
 */
export async function familyDailyTotals(
  db: Db,
  familyId: string,
  memberIds: string[] | null,
  from: string | null,
  to: string | null,
): Promise<DbResult<CategoryValue[]>> {
  if ((from && !isDate(from)) || (to && !isDate(to)) || (from && to && from > to)) return fail('invalid');
  if (memberIds && memberIds.length === 0) return ok([]);
  try {
    // The API returns at most a page of rows per call, with no error past it. Read page by page in a
    // stable order until a page comes back empty, and fail rather than return part of the history.
    const rows: CategoryValue[] = [];
    for (let i = 0; i < TOTALS_MAX_PAGES; i += 1) {
      const { data, error } = await db
        .rpc('family_daily_totals', { p_family: familyId, p_members: memberIds, p_from: from, p_to: to })
        .order('member_id')
        .order('value_date')
        .order('category')
        .range(rows.length, rows.length + TOTALS_PAGE_SIZE - 1);
      if (error) return fail(toErrorCode(error));
      // Only an empty list ends the read; a missing body is a failure, not the end.
      if (!Array.isArray(data)) return fail('unknown');
      const batch = data;
      if (batch.length === 0) return ok(rows);
      for (const row of batch) {
        rows.push({ memberId: row.member_id, date: row.value_date, category: row.category, valuePaise: row.value_paise });
      }
    }
    return fail('unknown');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** Rows per call to family_daily_totals, the API's default cap. */
const TOTALS_PAGE_SIZE = 1000;
/** A stop for a runaway read: 200 pages is 200,000 category rows. */
const TOTALS_MAX_PAGES = 200;

/** Sum the values of the given members per day. Days come back in date order. */
export function sumByDay(values: CategoryValue[], memberIds: ReadonlySet<string>): { date: string; totalPaise: number }[] {
  const totals = new Map<string, number>();
  for (const value of values) {
    if (!memberIds.has(value.memberId)) continue;
    totals.set(value.date, (totals.get(value.date) ?? 0) + value.valuePaise);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, totalPaise]) => ({ date, totalPaise }));
}

/**
 * Save the caller's own values for a day up to today, past days included,
 * through the same RPC and checks as saveMyCategoryValues. A category set by
 * holdings that day is refused, because the saved value would not show. 0
 * removes the category value for that day.
 */
export async function saveMyDayValues(
  db: Db,
  userId: string,
  date: string,
  values: DayValues,
  today: string = localToday(),
): Promise<DbResult<number>> {
  if (!isDate(date) || date > today || !isValidDayValues(values)) return fail('invalid');
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return fail('not_found');
  const memberId = mine.value.memberId;
  const day = await readDayValues(db, [memberId], date);
  if (!day.ok) return day;
  const locked = day.value[0]?.categories ?? {};
  const blocked = Object.keys(values).some((key) => isCategory(key) && locked[key]?.editable === false);
  if (blocked) return fail('not_allowed');
  return saveForOwnMember(db, memberId, date, values);
}
