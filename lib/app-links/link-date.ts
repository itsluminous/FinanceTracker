import { format, isValid, parse } from 'date-fns';

/** Why a link did not open the day it named. */
export type LinkNotice = 'invalidDate' | 'futureDate' | 'noValues' | 'unknownLink';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day a `?date=` value names, as yyyy-MM-dd, or null when it is not exactly a real calendar
 * day in that form ("2026", "2026-02-30", "2026-11-28T10:00" and "+002026-11-28" are all null).
 * Ported from BankrollTracker's link-date.ts.
 */
export function parseDayParam(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !DAY_RE.test(raw)) return null;
  const d = parse(raw, 'yyyy-MM-dd', new Date(2000, 0, 1));
  return isValid(d) && format(d, 'yyyy-MM-dd') === raw ? raw : null;
}

export interface LinkTarget {
  /** The day to show, yyyy-MM-dd, or null when there is no day with values to show. */
  day: string | null;
  /** Set when the link's own day was not used. The note on screen says why. */
  notice: LinkNotice | null;
  /** The day the link asked for, when it was a readable day (for the note). */
  asked: string | null;
}

export interface ResolveInput {
  /** The raw `?date=` value, or null when the link has none. */
  raw: string | null;
  /** The days that have values, yyyy-MM-dd, any order. */
  valueDays: readonly string[];
  /** Today, yyyy-MM-dd, in the person's own time zone. */
  today: string;
}

/**
 * Which day a shared day link opens.
 * - No date: the latest day with values. No note.
 * - A date that is not a real yyyy-MM-dd day: the latest day, with a note.
 * - A date after today: the latest day, with a note.
 * - A past date with no values: the nearest day that has them (the earlier one on a tie).
 * - A date with values: that date.
 * When there are no values at all, the day is null and the page shows its empty state.
 */
export function resolveLinkDay({ raw, valueDays, today }: ResolveInput): LinkTarget {
  const days = [...new Set(valueDays.filter((d) => parseDayParam(d) !== null))].sort();
  const latest = days.length > 0 ? days[days.length - 1] : null;
  if (raw === null) return { day: latest, notice: null, asked: null };
  const day = parseDayParam(raw);
  if (day === null) return { day: latest, notice: 'invalidDate', asked: null };
  if (days.includes(day)) return { day, notice: null, asked: null };
  if (day > today) return { day: latest, notice: 'futureDate', asked: day };
  if (latest === null) return { day: null, notice: 'noValues', asked: day };
  return { day: nearestDay(days, day), notice: 'noValues', asked: day };
}

/** The day in `sorted` (ascending, non-empty) closest to `day`. The earlier one on a tie. */
function nearestDay(sorted: readonly string[], day: string): string {
  const t = dayNumber(day);
  let best = sorted[0];
  let bestGap = Infinity;
  for (const d of sorted) {
    const gap = Math.abs(dayNumber(d) - t);
    if (gap < bestGap) {
      best = d;
      bestGap = gap;
    }
  }
  return best;
}

/** Days since 1970-01-01 for a yyyy-MM-dd day, free of time zones and daylight saving. */
function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}
