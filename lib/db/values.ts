import type { CategoryKey, ValueSource } from '@/lib/database.types';
import { isCategory } from '@/lib/categories';
import { getMyMembership } from '@/lib/db/families';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';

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

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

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
  if (!isDate(date)) return fail('invalid');
  const entries = Object.entries(values);
  if (entries.length === 0 || entries.length > 20) return fail('invalid');
  if (!entries.every(([key, value]) => isCategory(key) && isPaise(value))) return fail('invalid');
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return fail('not_found');
  try {
    const { data, error } = await db.rpc('save_category_values', {
      p_member: mine.value.memberId,
      p_date: date,
      p_values: Object.fromEntries(entries),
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
    const { data, error } = await db.rpc('family_daily_totals', {
      p_family: familyId,
      p_members: memberIds,
      p_from: from,
      p_to: to,
    });
    if (error) return fail(toErrorCode(error));
    return ok(
      (data ?? []).map((row) => ({
        memberId: row.member_id,
        date: row.value_date,
        category: row.category,
        valuePaise: row.value_paise,
      })),
    );
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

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
