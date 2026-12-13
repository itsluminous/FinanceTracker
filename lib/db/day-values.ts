/**
 * Data for the Day-wise page: every date that has an entry, every member's
 * values on one date, and the signed-in person's own edits to a past date.
 *
 * Holdings come first. family_daily_totals counts a category from its holding
 * values when the member has any on that day, and from the category value
 * otherwise. So on a day where a category has holding values, a saved
 * category value is never shown. The day read marks such categories as not
 * editable, and saveMyDayValues refuses them, rather than saving a number
 * that would not show.
 */
import type { CategoryKey } from '@/lib/database.types';
import { isCategory } from '@/lib/categories';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';
import { isDate, saveMyCategoryValues, type DayValues } from '@/lib/db/values';
import { getMyMembership } from '@/lib/db/families';

/** PostgREST returns at most this many rows per request, so reads page by it. */
const PAGE_SIZE = 1000;
/** A stop for a runaway read. 200 pages is 200,000 rows. */
const MAX_PAGES = 200;

type DateRow = { value_date: string };

async function readAllDates(
  db: Db,
  table: 'category_values' | 'holding_values',
  memberIds: string[],
): Promise<DbResult<string[]>> {
  const dates: string[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await db
      .from(table)
      .select('value_date')
      .in('member_id', memberIds)
      .order('value_date', { ascending: false })
      .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
    if (error) return fail(toErrorCode(error));
    const rows = (data ?? []) as DateRow[];
    rows.forEach((row) => dates.push(row.value_date));
    if (rows.length < PAGE_SIZE) return ok(dates);
  }
  // Too much history to list here. Fail closed rather than show a partial list.
  return fail('unknown');
}

/**
 * Every date that has a value for any of these members, newest first and
 * without repeats. Pass one member id for one member's dates, or all the
 * family's member ids for the family. RLS returns rows only for members of
 * the caller's own family.
 */
export async function listValueDates(db: Db, memberIds: string[]): Promise<DbResult<string[]>> {
  if (memberIds.length === 0) return ok([]);
  try {
    const [stored, held] = await Promise.all([
      readAllDates(db, 'category_values', memberIds),
      readAllDates(db, 'holding_values', memberIds),
    ]);
    if (!stored.ok) return stored;
    if (!held.ok) return held;
    const unique = Array.from(new Set([...stored.value, ...held.value]));
    unique.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    return ok(unique);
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
  member_id: string;
  category: string;
  value_paise: number;
}

interface HoldingRow {
  member_id: string;
  value_paise: number;
  holdings: { category?: string } | { category?: string }[] | null;
}

/**
 * Every value of these members on one date, by member and category, with the
 * holding totals beside the saved category values. Members with nothing that
 * day are left out.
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
      db
        .from('category_values')
        .select('member_id, category, value_paise')
        .in('member_id', memberIds)
        .eq('value_date', date),
      db
        .from('holding_values')
        .select('member_id, value_paise, holdings(category)')
        .in('member_id', memberIds)
        .eq('value_date', date),
    ]);
    if (stored.error) return fail(toErrorCode(stored.error));
    if (held.error) return fail(toErrorCode(held.error));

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
    for (const row of (stored.data ?? []) as CategoryRow[]) {
      if (!allowed.has(row.member_id) || !isCategory(row.category)) continue;
      slot(row.member_id, row.category).categoryPaise = row.value_paise;
    }
    for (const row of (held.data ?? []) as unknown as HoldingRow[]) {
      const holding = Array.isArray(row.holdings) ? row.holdings[0] : row.holdings;
      const category = holding?.category;
      if (!allowed.has(row.member_id) || !category || !isCategory(category)) continue;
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

/** Today's date where the person is, as YYYY-MM-DD. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  if (!isDate(date) || date > today) return fail('invalid');
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return fail('not_found');
  const day = await readDayValues(db, [mine.value.memberId], date);
  if (!day.ok) return day;
  const locked = day.value[0]?.categories ?? {};
  const blocked = Object.keys(values).some((key) => isCategory(key) && locked[key]?.editable === false);
  if (blocked) return fail('not_allowed');
  return saveMyCategoryValues(db, userId, date, values);
}
