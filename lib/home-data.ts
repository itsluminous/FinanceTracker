/**
 * Turns family_daily_totals rows into what Home and Member detail show.
 *
 * A member's saved day is a full picture of their savings on that day: the
 * entry form saves every category at once. So a member's balance on any day
 * is their latest saved day on or before it, carried forward. The family
 * total on a day is the sum of those carried balances over the ticked
 * members. Everything here is pure, so it is tested without a database.
 */
import { format, parseISO, subMonths, subYears } from 'date-fns';
import type { CategoryKey } from '@/lib/database.types';
import type { CategoryValue } from '@/lib/db/values';
import type { FamilyMember } from '@/lib/db/members';

export interface MemberDay {
  date: string;
  categories: Partial<Record<CategoryKey, number>>;
  totalPaise: number;
}

export interface SeriesPoint {
  date: string;
  totalPaise: number;
  /** The total split by category, when the series carries it (familyCategorySeries). */
  categories?: Partial<Record<CategoryKey, number>>;
}

/** Each member's saved days, oldest first. */
export function groupByMember(values: readonly CategoryValue[]): Map<string, MemberDay[]> {
  const byMember = new Map<string, Map<string, MemberDay>>();
  for (const value of values) {
    let days = byMember.get(value.memberId);
    if (!days) {
      days = new Map();
      byMember.set(value.memberId, days);
    }
    let day = days.get(value.date);
    if (!day) {
      day = { date: value.date, categories: {}, totalPaise: 0 };
      days.set(value.date, day);
    }
    day.categories[value.category] = (day.categories[value.category] ?? 0) + value.valuePaise;
    day.totalPaise += value.valuePaise;
  }
  const out = new Map<string, MemberDay[]>();
  for (const [memberId, days] of byMember) {
    out.set(
      memberId,
      [...days.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    );
  }
  return out;
}

/** A member's latest saved day, or null when they have none. */
export function latestDay(history: Map<string, MemberDay[]>, memberId: string): MemberDay | null {
  const days = history.get(memberId);
  return days && days.length > 0 ? days[days.length - 1] : null;
}

/** A member's current balance: their latest saved day's total. 0 when they have none. */
export function latestTotal(history: Map<string, MemberDay[]>, memberId: string): number {
  return latestDay(history, memberId)?.totalPaise ?? 0;
}

/** Home's big number: the current balances of the ticked members, added up. */
export function familyTotal(history: Map<string, MemberDay[]>, ticked: ReadonlySet<string>): number {
  let total = 0;
  for (const memberId of ticked) total += latestTotal(history, memberId);
  return total;
}

/**
 * The family total on every day any ticked member saved values, each member
 * carried forward from their latest saved day. A member counts only from
 * their first saved day. The screens use familyCategorySeries, this totals-only
 * form is kept for callers that need no categories.
 */
export function familySeries(history: Map<string, MemberDay[]>, ticked: ReadonlySet<string>): SeriesPoint[] {
  return familyCategorySeries(history, ticked).map(({ date, totalPaise }) => ({ date, totalPaise }));
}

/**
 * familySeries with each day's total also split by category: the sum, over
 * the ticked members, of each member's carried-forward saved day.
 */
export function familyCategorySeries(history: Map<string, MemberDay[]>, ticked: ReadonlySet<string>): SeriesPoint[] {
  const members = [...ticked].map((id) => history.get(id) ?? []).filter((days) => days.length > 0);
  const dates = [...new Set(members.flatMap((days) => days.map((d) => d.date)))].sort();
  const cursor = members.map(() => -1);
  return dates.map((date) => {
    let total = 0;
    const categories: Partial<Record<CategoryKey, number>> = {};
    members.forEach((days, i) => {
      while (cursor[i] + 1 < days.length && days[cursor[i] + 1].date <= date) cursor[i] += 1;
      if (cursor[i] < 0) return;
      const day = days[cursor[i]];
      total += day.totalPaise;
      for (const [category, paise] of Object.entries(day.categories) as [CategoryKey, number][]) {
        categories[category] = (categories[category] ?? 0) + paise;
      }
    });
    return { date, totalPaise: total, categories };
  });
}

export interface CategoryShare {
  category: CategoryKey;
  totalPaise: number;
}

/** The current balance of the ticked members by category, largest first. Empty categories are left out. */
export function categoryBreakdown(history: Map<string, MemberDay[]>, ticked: ReadonlySet<string>): CategoryShare[] {
  const sums = new Map<CategoryKey, number>();
  for (const memberId of ticked) {
    const day = latestDay(history, memberId);
    if (!day) continue;
    for (const [category, paise] of Object.entries(day.categories) as [CategoryKey, number][]) {
      sums.set(category, (sums.get(category) ?? 0) + paise);
    }
  }
  return [...sums.entries()]
    .filter(([, paise]) => paise > 0)
    .map(([category, totalPaise]) => ({ category, totalPaise }))
    .sort((a, b) => b.totalPaise - a.totalPaise || (a.category < b.category ? -1 : 1));
}

export const TREND_RANGES = ['1m', '3m', '1y', '5y', 'all'] as const;
export type TrendRange = (typeof TREND_RANGES)[number];

/** First day of a range ending today, as yyyy-MM-dd. Null for all time. */
export function rangeStart(range: TrendRange, today: string): string | null {
  const end = parseISO(today);
  switch (range) {
    case '1m':
      return format(subMonths(end, 1), 'yyyy-MM-dd');
    case '3m':
      return format(subMonths(end, 3), 'yyyy-MM-dd');
    case '1y':
      return format(subYears(end, 1), 'yyyy-MM-dd');
    case '5y':
      return format(subYears(end, 5), 'yyyy-MM-dd');
    case 'all':
      return null;
  }
}

/**
 * The points from `from` on. When there are earlier points, the range opens
 * with the balance carried into it on its first day, so the line starts at
 * the left edge of the range instead of at the first save inside it. When
 * `today` is given and the last save is older, the last balance is carried
 * to today too, so a quiet range still shows a line and a change of zero.
 */
export function seriesFrom(series: readonly SeriesPoint[], from: string | null, today?: string): SeriesPoint[] {
  const before = from ? series.filter((p) => p.date < from) : [];
  const inside = from ? series.filter((p) => p.date >= from) : [...series];
  const points = from && before.length > 0 && inside[0]?.date !== from ? [carried(before[before.length - 1], from), ...inside] : inside;
  const last = points[points.length - 1];
  if (today && last && last.date < today) points.push(carried(last, today));
  return points;
}

/** A point's balance carried to another date, with its category split when it has one. */
function carried(p: SeriesPoint, date: string): SeriesPoint {
  return p.categories ? { date, totalPaise: p.totalPaise, categories: p.categories } : { date, totalPaise: p.totalPaise };
}

/** The members Home lists: everyone active, and anyone else whose saved values are part of the family's history. */
export function homeMembers(members: readonly FamilyMember[], history: Map<string, MemberDay[]>): FamilyMember[] {
  return members.filter((m) => m.status === 'active' || (history.get(m.id)?.length ?? 0) > 0);
}
