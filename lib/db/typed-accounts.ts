/**
 * Accounts the person types in by hand, for providers the app cannot read yet
 * (Settings > Accounts, and the typing part of Refresh balances).
 *
 * A typed account is a holdings row of the caller's own member with kind
 * 'typed', no login, and a ref of `<provider>.t<8 hex>`. Its values are
 * holding_values rows saved with source 'manual' through save_holding_values.
 * Read accounts use other kinds, so the two never meet on the unique key.
 * family_daily_totals carries each value forward until it is replaced
 * (supabase/migrations/20261220000000_carry_values_forward.sql), so saving
 * one account on its own date leaves the others as they were.
 *
 * Only the caller's own member is ever written. The member comes from the
 * caller's own membership row, never from an argument, and RLS and the RPC
 * check it again on the server.
 */
import type { CategoryKey } from '@/lib/database.types';
import { isCategory } from '@/lib/categories';
import { isDate, localToday } from '@/lib/db/dates';
import { readDayValues } from '@/lib/db/day-values';
import { getMyMembership } from '@/lib/db/families';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';
import { categoryById, providerById, typedEntryProviders, typedRegistryCategories } from '@/lib/providers/registry';

export const TYPED_KIND = 'typed';
/** A typed account is asked for again once its value is this many days old. */
export const TYPED_DUE_DAYS = 7;
/** The provider part of the ref for the one "Earlier total" account per category. */
export const EARLIER_PROVIDER = 'earlier';

const TYPED_REF_RE = /^([a-z][a-z0-9_]{1,29})\.t([0-9a-f]{8})$/;
const EARLIER_REF_RE = /^earlier\.([a-z_]{2,30})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_MAX = 60;
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

export interface TypedAccount {
  id: string;
  /** A registry provider id, or 'earlier' for the carried-over total of a category. */
  provider: string;
  category: CategoryKey;
  name: string;
  lastPaise: number | null;
  lastDate: string | null;
}

export interface NewTypedAccount {
  provider: string;
  category: CategoryKey;
  name: string;
  valuePaise: number;
  date: string;
}

/**
 * The value categories a provider's accounts are typed in for, in registry order: all it holds
 * while it has no reader, the ones its reader cannot read once it has one. Empty for a provider
 * that is read in full, or unknown.
 */
export function typedCategoriesFor(providerId: string): CategoryKey[] {
  const p = typedEntryProviders().find((x) => x.id === providerId);
  if (!p) return [];
  return [...new Set(typedRegistryCategories(p).flatMap((c) => categoryById(c)?.covers ?? []))];
}

/** The provider of a typed account's ref, or null when the ref is not a typed one. */
export function providerOfRef(ref: unknown): string | null {
  if (typeof ref !== 'string') return null;
  if (EARLIER_REF_RE.test(ref)) return EARLIER_PROVIDER;
  const m = TYPED_REF_RE.exec(ref);
  return m && providerById(m[1]) ? m[1] : null;
}

/**
 * The source a reader's takeover leaves on a typed account. Typed values are always saved as
 * 'manual', so a typed account with any 'refresh' value has been taken over by its provider's
 * reader: it is no longer listed, asked for or saved to, and its history stays as it was.
 */
export const TAKEN_OVER_SOURCE = 'refresh';

/**
 * The caller's own typed accounts of `provider` in `categories` that a reader takes over now:
 * not Earlier totals, and not taken over before. A reader that saves a category for a provider
 * saves a 0 for each of these on the same day, in the same save (saveMyHoldings), so the typed
 * value stops counting from that day and no day before it changes.
 */
export async function typedAccountsToTakeOver(db: Db, memberId: string, provider: string, categories: readonly CategoryKey[]): Promise<string[]> {
  if (!UUID_RE.test(memberId) || categories.length === 0 || !providerById(provider)) return [];
  const { data, error } = await db
    .from('holdings')
    .select('id, category, ref')
    .eq('member_id', memberId)
    .eq('kind', TYPED_KIND)
    .in('category', [...categories]);
  if (error) throw error;
  const ids = ((data ?? []) as { id: string; category: string; ref: string | null }[])
    .filter((r) => (categories as readonly string[]).includes(r.category) && providerOfRef(r.ref) === provider)
    .map((r) => r.id);
  if (ids.length === 0) return [];
  const done = await db.from('holding_values').select('holding_id').eq('member_id', memberId).in('holding_id', ids).eq('source', TAKEN_OVER_SOURCE);
  if (done.error) throw done.error;
  const taken = new Set(((done.data ?? []) as { holding_id: string }[]).map((v) => v.holding_id));
  return ids.filter((id) => !taken.has(id));
}

function newToken(): string {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The day `days` days before `today` (both YYYY-MM-DD). */
export function daysBefore(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** The accounts Refresh balances asks for: no value yet, or a value TYPED_DUE_DAYS days old or more. */
export function dueTypedAccounts(accounts: readonly TypedAccount[], today: string, days = TYPED_DUE_DAYS): TypedAccount[] {
  const cutoff = daysBefore(today, days);
  return accounts.filter((a) => a.lastDate === null || a.lastDate <= cutoff);
}

function validValue(paise: unknown): paise is number {
  return typeof paise === 'number' && Number.isSafeInteger(paise) && paise >= 0;
}

async function myMemberId(db: Db, userId: string): Promise<DbResult<string>> {
  const mine = await getMyMembership(db, userId);
  if (!mine.ok) return mine;
  if (!mine.value) return fail('not_found');
  return ok(mine.value.memberId);
}

interface HoldingRow {
  id: string;
  category: string;
  label: string;
  ref: string | null;
}

async function readTyped(db: Db, memberId: string): Promise<TypedAccount[]> {
  const { data, error } = await db
    .from('holdings')
    .select('id, category, label, ref')
    .eq('member_id', memberId)
    .eq('kind', TYPED_KIND)
    .order('id', { ascending: true });
  if (error) throw error;
  const rows = ((data ?? []) as HoldingRow[]).filter((r) => isCategory(r.category) && providerOfRef(r.ref));
  const latest = new Map<string, { value_date: string; value_paise: number }>();
  // Accounts a reader took over (see TAKEN_OVER_SOURCE): kept with their history, never listed.
  const takenOver = new Set<string>();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    let count = 0;
    for (let page = 0; ; page += 1) {
      if (page >= MAX_PAGES) throw new Error('too many values');
      const res = await db
        .from('holding_values')
        .select('id, holding_id, value_date, value_paise, source')
        .eq('member_id', memberId)
        .in('holding_id', ids)
        .order('id', { ascending: true })
        .range(count, count + PAGE_SIZE - 1);
      if (res.error) throw res.error;
      const batch = (res.data ?? []) as { holding_id: string; value_date: string; value_paise: number; source?: string }[];
      if (batch.length === 0) break;
      count += batch.length;
      for (const v of batch) {
        if (v.source === TAKEN_OVER_SOURCE) takenOver.add(v.holding_id);
        const seen = latest.get(v.holding_id);
        if (!seen || v.value_date > seen.value_date) latest.set(v.holding_id, v);
      }
    }
  }
  return rows.filter((r) => !takenOver.has(r.id)).map((r) => {
    const v = latest.get(r.id);
    return {
      id: r.id,
      provider: providerOfRef(r.ref) as string,
      category: r.category as CategoryKey,
      name: r.label,
      lastPaise: v ? v.value_paise : null,
      lastDate: v ? v.value_date : null,
    };
  });
}

/** The caller's own typed accounts, each with its latest value and date. */
export async function listMyTypedAccounts(db: Db, userId: string): Promise<DbResult<TypedAccount[]>> {
  try {
    const member = await myMemberId(db, userId);
    if (!member.ok) return member;
    return ok(await readTyped(db, member.value));
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

async function saveValues(db: Db, memberId: string, date: string, items: { holdingId: string; valuePaise: number }[]) {
  const { error } = await db.rpc('save_holding_values', {
    p_member: memberId,
    p_date: date,
    p_values: items.map((i) => ({ holding_id: i.holdingId, value_paise: i.valuePaise, units: null, price_micros: null })),
    p_source: 'manual',
  });
  if (error) throw error;
}

/**
 * Adds one typed account with its first value. When its category still counts a value typed in
 * Add or edit my values, and no account holds that category yet, that value is kept as an
 * "Earlier total" account on the same date. Otherwise the new account would replace it on Home.
 */
export async function addMyTypedAccount(
  db: Db,
  userId: string,
  input: NewTypedAccount,
  earlierName: string,
  today: string = localToday(),
): Promise<DbResult<TypedAccount>> {
  const name = input.name.trim();
  if (
    !typedCategoriesFor(input.provider).includes(input.category) ||
    name.length < 1 ||
    name.length > NAME_MAX ||
    !validValue(input.valuePaise) ||
    !isDate(input.date) ||
    input.date > today
  ) {
    return fail('invalid');
  }
  try {
    const member = await myMemberId(db, userId);
    if (!member.ok) return member;
    const memberId = member.value;
    const day = await readDayValues(db, [memberId], today);
    if (!day.ok) return day;
    const current = day.value[0]?.categories[input.category];
    const earlier = current && current.holdingsPaise === null && (current.categoryPaise ?? 0) > 0 ? (current.categoryPaise as number) : null;

    const rows = [{ member_id: memberId, provider_login_id: null, category: input.category, kind: TYPED_KIND, label: name, ref: `${input.provider}.t${newToken()}` }];
    if (earlier !== null) {
      rows.push({ member_id: memberId, provider_login_id: null, category: input.category, kind: TYPED_KIND, label: earlierName, ref: `${EARLIER_PROVIDER}.${input.category}` });
    }
    const ins = await db.from('holdings').insert(rows).select('id, ref');
    if (ins.error) return fail(toErrorCode(ins.error));
    const made = (ins.data ?? []) as { id: string; ref: string }[];
    const account = made.find((m) => m.ref === rows[0].ref);
    const earlierRow = made.find((m) => m.ref !== rows[0].ref);
    if (!account || (earlier !== null && !earlierRow)) return fail('unknown');
    const items = [{ holdingId: account.id, valuePaise: input.valuePaise }];
    if (earlierRow && earlier !== null) items.push({ holdingId: earlierRow.id, valuePaise: earlier });
    try {
      await saveValues(db, memberId, input.date, items);
    } catch (error) {
      // An account with no value would show as 0. Take it back out, best effort.
      await db.from('holdings').delete().in('id', made.map((m) => m.id)).eq('member_id', memberId).eq('kind', TYPED_KIND);
      return fail(toErrorCode(error));
    }
    return ok({ id: account.id, provider: input.provider, category: input.category, name, lastPaise: input.valuePaise, lastDate: input.date });
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** Saves new values for some of the caller's own typed accounts, all on one date. */
export async function saveMyTypedValues(
  db: Db,
  userId: string,
  date: string,
  items: readonly { holdingId: string; valuePaise: number }[],
  today: string = localToday(),
): Promise<DbResult<number>> {
  if (!isDate(date) || date > today || items.length < 1 || items.length > 200) return fail('invalid');
  if (items.some((i) => !UUID_RE.test(i.holdingId) || !validValue(i.valuePaise))) return fail('invalid');
  try {
    const member = await myMemberId(db, userId);
    if (!member.ok) return member;
    const mine = new Set((await readTyped(db, member.value)).map((a) => a.id));
    // Only typed accounts: a read account's value comes from its provider. A takeover that lands
    // between this read and the save below, on the same day, is overwritten by the manual value;
    // the provider's next read finds no takeover mark and takes the account over again.
    if (items.some((i) => !mine.has(i.holdingId))) return fail('not_allowed');
    await saveValues(db, member.value, date, [...items]);
    return ok(items.length);
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** Removes one of the caller's own typed accounts and every value saved for it. */
export async function removeMyTypedAccount(db: Db, userId: string, holdingId: string): Promise<DbResult<true>> {
  if (!UUID_RE.test(holdingId)) return fail('invalid');
  try {
    const member = await myMemberId(db, userId);
    if (!member.ok) return member;
    const { data, error } = await db
      .from('holdings')
      .delete()
      .eq('id', holdingId)
      .eq('member_id', member.value)
      .eq('kind', TYPED_KIND)
      .select('id');
    if (error) return fail(toErrorCode(error));
    return (data ?? []).length === 1 ? ok(true) : fail('not_found');
  } catch (error) {
    return fail(toErrorCode(error));
  }
}
