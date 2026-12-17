/**
 * The Day-wise page's logic, kept apart from the screen so it can be tested
 * on its own: grouping the days by month, reading what a person typed, the
 * totals for a person and for the family, and which values changed.
 */
import { format, parseISO } from 'date-fns';
import { HIGH_MEDIUM_RISK_CATEGORIES, LOW_RISK_CATEGORIES } from '@/lib/categories';
import type { CategoryKey } from '@/lib/database.types';
import type { DayCategory } from '@/lib/db/day-values';
import type { DayValues } from '@/lib/db/values';
import { paiseToInput } from '@/lib/money';

export type DayCategories = Partial<Record<CategoryKey, DayCategory>>;
export type DayInputs = Partial<Record<CategoryKey, string>>;

/** Why a box cannot be saved. Each has its own message in the translation file. */
export type FieldError = 'negative' | 'decimals' | 'notNumber' | 'tooBig';

export const RISK_GROUPS = [
  { id: 'higher', categories: HIGH_MEDIUM_RISK_CATEGORIES },
  { id: 'lower', categories: LOW_RISK_CATEGORIES },
] as const;

/** Days that share a month, newest first, as the day list shows them. */
export interface MonthGroup {
  /** YYYY-MM */
  month: string;
  dates: string[];
}

/** Group days (YYYY-MM-DD, newest first) by month, keeping their order. */
export function groupByMonth(dates: readonly string[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const date of dates) {
    const month = date.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last && last.month === month) last.dates.push(date);
    else groups.push({ month, dates: [date] });
  }
  return groups;
}

/** "December 2026" for 2026-12. */
export function monthLabel(month: string): string {
  return format(parseISO(`${month}-01`), 'MMMM yyyy');
}

/** "Sat, 12 Dec 2026" for the day list. */
export function dayLabel(date: string): string {
  return format(parseISO(date), 'EEE, d MMM yyyy');
}

/** "12 Dec 2026" for sentences. */
export function dayShort(date: string): string {
  return format(parseISO(date), 'd MMM yyyy');
}

/**
 * Read one box as rupees. Commas, spaces and ₹ are ignored, and an empty box
 * is 0. Anything else that is not a number of rupees with up to two digits
 * after the point gets the reason it cannot be saved.
 */
export function readAmount(text: string): { paise: number } | { error: FieldError } {
  const value = text.replace(/[,\s₹]/g, '');
  if (value === '') return { paise: 0 };
  if (/^-(\d+(\.\d*)?|\.\d+)$/.test(value)) return { error: 'negative' };
  if (/^(\d+)?\.\d{3,}$/.test(value)) return { error: 'decimals' };
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(value);
  // A point with nothing after it, as in 12. while typing, reads as 12.
  if (!match || (match[1] === '' && !match[2])) return { error: 'notNumber' };
  const paise = Number(match[1] || '0') * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? { paise } : { error: 'tooBig' };
}

/** What the app counts for one category: the holdings when there are any, else the saved value. */
export function amountOf(category: DayCategory | undefined): number {
  return category?.effectivePaise ?? 0;
}

/** True when a person has any value on the day. */
export function hasValues(categories: DayCategories | undefined): boolean {
  return !!categories && Object.values(categories).some((c) => c && (c.categoryPaise !== null || c.holdingsPaise !== null));
}

export function groupTotal(categories: DayCategories | undefined, keys: readonly CategoryKey[]): number {
  return keys.reduce((sum, key) => sum + amountOf(categories?.[key]), 0);
}

export function personTotal(categories: DayCategories | undefined): number {
  return RISK_GROUPS.reduce((sum, group) => sum + groupTotal(categories, group.categories), 0);
}

/** Categories that show in view mode: the ones with a value on the day. */
export function shownCategories(categories: DayCategories | undefined, keys: readonly CategoryKey[]): CategoryKey[] {
  return keys.filter((key) => {
    const c = categories?.[key];
    return !!c && (c.categoryPaise !== null || c.holdingsPaise !== null);
  });
}

/** True when holdings set this category on the day, so it cannot be changed here (D13). */
export function isLocked(categories: DayCategories | undefined, key: CategoryKey): boolean {
  return categories?.[key]?.editable === false;
}

/** The text each editable box starts with: the saved value, or empty. */
export function startInputs(categories: DayCategories | undefined): DayInputs {
  const inputs: DayInputs = {};
  for (const group of RISK_GROUPS) {
    for (const key of group.categories) {
      if (isLocked(categories, key)) continue;
      inputs[key] = paiseToInput(categories?.[key]?.categoryPaise ?? 0);
    }
  }
  return inputs;
}

export interface EditCheck {
  /** Changed editable categories, ready for saveMyDayValues. 0 removes a value. */
  changes: DayValues;
  /** Boxes that cannot be saved, by category. */
  errors: Partial<Record<CategoryKey, FieldError>>;
  /** Boxes that differ from the start: changed values and boxes with an error. */
  dirty: number;
}

/**
 * Compare what was typed with what is saved. Categories set by holdings are
 * never part of a save, whatever their box holds.
 */
export function checkEdits(categories: DayCategories | undefined, inputs: DayInputs): EditCheck {
  const changes: DayValues = {};
  const errors: Partial<Record<CategoryKey, FieldError>> = {};
  let dirty = 0;
  for (const group of RISK_GROUPS) {
    for (const key of group.categories) {
      if (isLocked(categories, key)) continue;
      const text = inputs[key];
      if (text === undefined) continue;
      const read = readAmount(text);
      if ('error' in read) {
        errors[key] = read.error;
        dirty += 1;
        continue;
      }
      const saved = categories?.[key]?.categoryPaise ?? 0;
      if (read.paise !== saved) {
        changes[key] = read.paise;
        dirty += 1;
      }
    }
  }
  return { changes, errors, dirty };
}

export interface DayPerson {
  id: string;
  name: string;
  isYou: boolean;
  /** True for a member with no account, whose values nobody can change. */
  noAccount: boolean;
}

/**
 * The people shown for a day: active members and anyone with values that
 * day, the signed-in person first, then the family's own order.
 */
export function dayPeople(
  members: readonly { id: string; displayName: string; status: string }[],
  myMemberId: string,
  withValues: ReadonlySet<string>,
): DayPerson[] {
  const shown = members.filter((m) => m.status === 'active' || m.id === myMemberId || withValues.has(m.id));
  const people = shown.map((m) => ({ id: m.id, name: m.displayName, isYou: m.id === myMemberId, noAccount: m.status === 'placeholder' }));
  return [...people.filter((p) => p.isYou), ...people.filter((p) => !p.isYou)];
}
