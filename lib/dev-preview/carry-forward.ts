/**
 * The rule family_daily_totals follows since the carry-forward migration
 * (supabase/migrations/20261220000000_carry_values_forward.sql), in plain
 * TypeScript. The dev preview's fake database uses it, and a unit test pins
 * it, so the preview and the SQL agree.
 *
 * On every day a member saved anything, each category's value is carried
 * forward until it is replaced:
 * - a category with holdings valued on or before the day counts the sum of
 *   each holding's latest value on or before the day,
 * - else it counts its latest category value on or before the day.
 * A 0 is a value like any other, so a cleared category stays cleared.
 */
export interface CarryCategoryRow {
  member_id: string;
  value_date: string;
  category: string;
  value_paise: number;
}

export interface CarryHoldingRow {
  holding_id: string;
  member_id: string;
  category: string;
  value_date: string;
  value_paise: number;
}

export interface CarriedTotal {
  member_id: string;
  value_date: string;
  category: string;
  value_paise: number;
}

/** Rows are expected to be the member's whole history up to `to`, so a value saved before `from` still carries in. */
export function carryForward(
  categories: readonly CarryCategoryRow[],
  holdings: readonly CarryHoldingRow[],
  range: { from?: string | null; to?: string | null } = {},
): CarriedTotal[] {
  const inRange = (d: string) => (!range.from || d >= range.from) && (!range.to || d <= range.to);
  const days = new Map<string, Set<string>>();
  for (const r of [...categories, ...holdings]) {
    if (!inRange(r.value_date)) continue;
    const set = days.get(r.member_id) ?? new Set<string>();
    set.add(r.value_date);
    days.set(r.member_id, set);
  }
  const out: CarriedTotal[] = [];
  for (const [member, dates] of days) {
    const mineC = categories.filter((r) => r.member_id === member);
    const mineH = holdings.filter((r) => r.member_id === member);
    for (const day of [...dates].sort()) {
      const latestHolding = new Map<string, CarryHoldingRow>();
      for (const h of mineH) {
        if (h.value_date > day) continue;
        const seen = latestHolding.get(h.holding_id);
        if (!seen || h.value_date > seen.value_date) latestHolding.set(h.holding_id, h);
      }
      const held = new Map<string, number>();
      for (const h of latestHolding.values()) held.set(h.category, (held.get(h.category) ?? 0) + h.value_paise);
      const latestCategory = new Map<string, CarryCategoryRow>();
      for (const c of mineC) {
        if (c.value_date > day) continue;
        const seen = latestCategory.get(c.category);
        if (!seen || c.value_date > seen.value_date) latestCategory.set(c.category, c);
      }
      for (const [category, value_paise] of held) out.push({ member_id: member, value_date: day, category, value_paise });
      for (const [category, c] of latestCategory) {
        if (!held.has(category)) out.push({ member_id: member, value_date: day, category, value_paise: c.value_paise });
      }
    }
  }
  return out;
}
