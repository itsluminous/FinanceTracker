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
 *
 * US stocks are typed in dollars. Each value keeps the dollars, the ECB USD to
 * INR rate and the rate's date, and value_paise is the rupees at that rate
 * (supabase/migrations/20261222000000_us_stocks_dollars.sql). Every Refresh
 * balances run saves the same dollars again for that day at the day's rate
 * (refreshMyUsdRates), so totals follow the rate. Those copies are not typed
 * values, so they do not reset when the app next asks for the dollars.
 */
import type { CategoryKey } from '@/lib/database.types';
import { isCategory } from '@/lib/categories';
import { isDate, localToday } from '@/lib/db/dates';
import { readDayValues } from '@/lib/db/day-values';
import { getMyMembership } from '@/lib/db/families';
import { fail, ok, toErrorCode, type Db, type DbResult } from '@/lib/db/types';
import type { UsdInrResult } from '@/lib/fx/frankfurter';
import { MAX_RATE_MICROS, MAX_USD_CENTS, usdToPaise } from '@/lib/fx/usd';
import { categoryById, providerById, typedEntryProviders, typedRegistryCategories } from '@/lib/providers/registry';

export const TYPED_KIND = 'typed';
/** A typed account is asked for again once its value is this many days old. */
export const TYPED_DUE_DAYS = 7;
/** The provider part of the ref for the one "Earlier total" account per category. */
export const EARLIER_PROVIDER = 'earlier';
/** The category whose typed accounts are typed in dollars. */
export const USD_CATEGORY: CategoryKey = 'us_stocks';
/** Home tries to update a US stocks rate, and then offers to, once it is this many months old. */
export const USD_RATE_OLD_MONTHS = 3;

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
  /** The dollars, the rate and the rate's date of the latest value, when it was saved in dollars. */
  lastUsd: UsdValue | null;
  /**
   * The day the latest value was typed. A rate update saves a copy of the dollars on a later day,
   * which keeps the day they were typed (usd_typed_on). Equal to lastDate for a value without
   * dollars.
   */
  lastTypedDate: string | null;
}

/** A value typed in dollars: whole cents, the rate as micros (rupees for $1 times 1,000,000), and the rate's date. */
export interface UsdValue {
  cents: number;
  rateMicros: number;
  rateDate: string;
}

export interface TypedValueItem {
  holdingId: string;
  valuePaise: number;
  /** Only for a US stocks account. valuePaise must be usdToPaise(cents, rateMicros). */
  usd?: UsdValue | null;
  /**
   * The day the dollars were typed, for a rate copy of dollars typed earlier. Left out, the
   * dollars count as typed for the day being saved, and the database then gives the same dollars
   * to later copies of that day's or older dollars.
   */
  usdTypedOn?: string;
}

/** True when the account is typed in dollars: a US stocks account that is not an Earlier total. */
export function isUsdAccount(a: Pick<TypedAccount, 'category' | 'provider'>): boolean {
  return a.category === USD_CATEGORY && a.provider !== EARLIER_PROVIDER;
}

export interface NewTypedAccount {
  provider: string;
  category: CategoryKey;
  name: string;
  valuePaise: number;
  date: string;
  usd?: UsdValue | null;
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

/** The day `months` months before `today` (both YYYY-MM-DD), kept to the last day of a shorter month. */
export function monthsBefore(today: string, months: number): string {
  const [y, m, d] = today.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** True when a typed account is due for a new value: none yet, or typed TYPED_DUE_DAYS days ago or more. */
export function isDue(a: Pick<TypedAccount, 'lastTypedDate'>, today: string, days = TYPED_DUE_DAYS): boolean {
  return a.lastTypedDate === null || a.lastTypedDate <= daysBefore(today, days);
}

/** The accounts Refresh balances asks for: no value yet, or a value typed TYPED_DUE_DAYS days ago or more. */
export function dueTypedAccounts(accounts: readonly TypedAccount[], today: string, days = TYPED_DUE_DAYS): TypedAccount[] {
  return accounts.filter((a) => isDue(a, today, days));
}

/**
 * The oldest rate among the caller's dollar accounts when it is USD_RATE_OLD_MONTHS months old or
 * more, or null. Home updates the rates then, and offers to when that fails.
 */
export function oldUsdRateDate(accounts: readonly TypedAccount[], today: string): string | null {
  const cutoff = monthsBefore(today, USD_RATE_OLD_MONTHS);
  const old = accounts.filter((a) => isUsdAccount(a) && a.lastUsd && a.lastUsd.rateDate <= cutoff).map((a) => (a.lastUsd as UsdValue).rateDate);
  return old.length > 0 ? old.sort()[0] : null;
}

/** The newest rate any of the caller's dollar accounts was saved with, on or before `day`. */
export function lastKnownRate(accounts: readonly TypedAccount[], day: string): Omit<UsdValue, 'cents'> | null {
  let best: Omit<UsdValue, 'cents'> | null = null;
  for (const a of accounts) {
    const u = a.lastUsd;
    if (u && u.rateDate <= day && (!best || u.rateDate > best.rateDate)) best = { rateMicros: u.rateMicros, rateDate: u.rateDate };
  }
  return best;
}

function validValue(paise: unknown): paise is number {
  return typeof paise === 'number' && Number.isSafeInteger(paise) && paise >= 0;
}

/** The same rules the database check keeps (holding_values_usd_check). */
function validUsd(usd: UsdValue, valuePaise: number, date: string): boolean {
  return (
    Number.isSafeInteger(usd.cents) &&
    usd.cents >= 0 &&
    usd.cents <= MAX_USD_CENTS &&
    Number.isSafeInteger(usd.rateMicros) &&
    usd.rateMicros > 0 &&
    usd.rateMicros <= MAX_RATE_MICROS &&
    isDate(usd.rateDate) &&
    usd.rateDate <= date &&
    usdToPaise(usd.cents, usd.rateMicros) === valuePaise
  );
}

/** Each item has a valid value, and dollars only for a dollar account. */
function validItems(items: readonly TypedValueItem[], date: string, usdIds: ReadonlySet<string>): boolean {
  return items.every((i) => {
    if (!UUID_RE.test(i.holdingId) || !validValue(i.valuePaise)) return false;
    if (!i.usd) return i.usdTypedOn === undefined;
    if (i.usdTypedOn !== undefined && !(isDate(i.usdTypedOn) && i.usdTypedOn <= date)) return false;
    return usdIds.has(i.holdingId) && validUsd(i.usd, i.valuePaise, date);
  });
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
  const values = new Map<string, ValueRow[]>();
  // Accounts a reader took over (see TAKEN_OVER_SOURCE): kept with their history, never listed.
  const takenOver = new Set<string>();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    let count = 0;
    for (let page = 0; ; page += 1) {
      if (page >= MAX_PAGES) throw new Error('too many values');
      const res = await db
        .from('holding_values')
        .select('id, holding_id, value_date, value_paise, source, usd_cents, fx_rate_micros, fx_rate_date, usd_typed_on')
        .eq('member_id', memberId)
        .in('holding_id', ids)
        .order('id', { ascending: true })
        .range(count, count + PAGE_SIZE - 1);
      if (res.error) throw res.error;
      const batch = (res.data ?? []) as ValueRow[];
      if (batch.length === 0) break;
      count += batch.length;
      for (const v of batch) {
        if (v.source === TAKEN_OVER_SOURCE) takenOver.add(v.holding_id);
        const list = values.get(v.holding_id) ?? [];
        list.push(v);
        values.set(v.holding_id, list);
      }
    }
  }
  return rows.filter((r) => !takenOver.has(r.id)).map((r) => {
    const list = (values.get(r.id) ?? []).sort((a, b) => (a.value_date < b.value_date ? 1 : a.value_date > b.value_date ? -1 : 0));
    const v = list[0];
    const usd = v ? usdOf(v) : null;
    return {
      id: r.id,
      provider: providerOfRef(r.ref) as string,
      category: r.category as CategoryKey,
      name: r.label,
      lastPaise: v ? v.value_paise : null,
      lastDate: v ? v.value_date : null,
      lastUsd: usd,
      lastTypedDate: v ? typedDate(list) : null,
    };
  });
}

interface ValueRow {
  holding_id: string;
  value_date: string;
  value_paise: number;
  source?: string;
  usd_cents?: number | null;
  fx_rate_micros?: number | null;
  fx_rate_date?: string | null;
  usd_typed_on?: string | null;
}

function usdOf(v: ValueRow): UsdValue | null {
  if (typeof v.usd_cents !== 'number' || typeof v.fx_rate_micros !== 'number' || typeof v.fx_rate_date !== 'string') return null;
  return { cents: v.usd_cents, rateMicros: v.fx_rate_micros, rateDate: v.fx_rate_date };
}

/**
 * The day the newest value was typed, from values sorted newest first: its usd_typed_on. The
 * database sets it on every row with dollars. A test row without it falls back to the first day
 * of its run of equal dollars.
 */
function typedDate(newestFirst: readonly ValueRow[]): string {
  if (typeof newestFirst[0].usd_typed_on === 'string') return newestFirst[0].usd_typed_on;
  const cents = newestFirst[0].usd_cents;
  if (typeof cents !== 'number') return newestFirst[0].value_date;
  let day = newestFirst[0].value_date;
  for (const v of newestFirst) {
    if (v.usd_cents !== cents) break;
    day = v.value_date;
  }
  return day;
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

async function saveValues(db: Db, memberId: string, date: string, items: readonly TypedValueItem[]) {
  const { error } = await db.rpc('save_holding_values', {
    p_member: memberId,
    p_date: date,
    p_values: items.map((i) => ({
      holding_id: i.holdingId,
      value_paise: i.valuePaise,
      units: null,
      price_micros: null,
      usd_cents: i.usd ? i.usd.cents : null,
      fx_rate_micros: i.usd ? i.usd.rateMicros : null,
      fx_rate_date: i.usd ? i.usd.rateDate : null,
      usd_typed_on: i.usd ? (i.usdTypedOn ?? date) : null,
    })),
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
    input.date > today ||
    (input.usd != null && (input.category !== USD_CATEGORY || !validUsd(input.usd, input.valuePaise, input.date)))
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
    const items: TypedValueItem[] = [{ holdingId: account.id, valuePaise: input.valuePaise, usd: input.usd ?? null }];
    if (earlierRow && earlier !== null) items.push({ holdingId: earlierRow.id, valuePaise: earlier });
    try {
      await saveValues(db, memberId, input.date, items);
    } catch (error) {
      // An account with no value would show as 0. Take it back out, best effort.
      await db.from('holdings').delete().in('id', made.map((m) => m.id)).eq('member_id', memberId).eq('kind', TYPED_KIND);
      return fail(toErrorCode(error));
    }
    return ok({
      id: account.id,
      provider: input.provider,
      category: input.category,
      name,
      lastPaise: input.valuePaise,
      lastDate: input.date,
      lastUsd: input.usd ?? null,
      lastTypedDate: input.date,
    });
  } catch (error) {
    return fail(toErrorCode(error));
  }
}

/** Saves new values for some of the caller's own typed accounts, all on one date. */
export async function saveMyTypedValues(
  db: Db,
  userId: string,
  date: string,
  items: readonly TypedValueItem[],
  today: string = localToday(),
): Promise<DbResult<number>> {
  if (!isDate(date) || date > today || items.length < 1 || items.length > 200) return fail('invalid');
  if (items.some((i) => !UUID_RE.test(i.holdingId) || !validValue(i.valuePaise))) return fail('invalid');
  try {
    const member = await myMemberId(db, userId);
    if (!member.ok) return member;
    const accounts = await readTyped(db, member.value);
    const mine = new Set(accounts.map((a) => a.id));
    if (!validItems(items, date, new Set(accounts.filter(isUsdAccount).map((a) => a.id)))) return fail('invalid');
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

export type UsdRateRefresh =
  /** The caller has no account with dollars saved yet. Nothing was fetched. */
  | { kind: 'none' }
  /**
   * Every dollar account already has the day's rate, or a later one typed by hand. Nothing was
   * saved. The rate is the one they use, or null when they use different ones.
   */
  | { kind: 'upToDate'; rate: { rateMicros: number; rateDate: string } | null }
  | { kind: 'updated'; count: number; rateMicros: number; rateDate: string }
  /** The rate could not be fetched or saved. Every account keeps its last rate. */
  | { kind: 'failed'; offline: boolean };

/**
 * Saves each of the caller's dollar accounts again for `today`, with the same dollars at the
 * day's ECB rate, so totals follow the rate. Refresh balances runs it each time, and Home runs it
 * when a rate is USD_RATE_OLD_MONTHS months old. An account is left as it is when it already has
 * that rate, or a rate from a later day, which can only be one typed by hand. A rate typed by
 * hand for the ECB rate's own day is replaced. The values are saved as 'manual', like every typed
 * value, so a provider reader never mistakes them for its own.
 */
export async function refreshMyUsdRates(
  db: Db,
  userId: string,
  getRate: (day: string) => Promise<UsdInrResult>,
  today: string = localToday(),
): Promise<UsdRateRefresh> {
  if (!isDate(today)) return { kind: 'failed', offline: false };
  try {
    const member = await myMemberId(db, userId);
    if (!member.ok) return { kind: 'failed', offline: member.error === 'network' };
    const accounts = (await readTyped(db, member.value)).filter((a) => isUsdAccount(a) && a.lastUsd);
    if (accounts.length === 0) return { kind: 'none' };
    const got = await getRate(today);
    if (got.kind !== 'ok') return { kind: 'failed', offline: got.kind === 'failed' && (got.reason === 'network' || got.reason === 'timeout') };
    const { rateMicros, rateDate } = got.rate;
    const items: TypedValueItem[] = [];
    const kept = new Map<string, Omit<UsdValue, 'cents'>>();
    for (const a of accounts) {
      const u = a.lastUsd as UsdValue;
      // A rate from a later day stays, and so does the same rate. A rate typed by hand for the
      // ECB rate's own day is replaced, because the ECB rate is the one the app trusts.
      if (u.rateDate > rateDate || (u.rateDate === rateDate && u.rateMicros === rateMicros) || (a.lastDate ?? '') > today) {
        kept.set(`${u.rateMicros}@${u.rateDate}`, { rateMicros: u.rateMicros, rateDate: u.rateDate });
        continue;
      }
      const paise = usdToPaise(u.cents, rateMicros);
      if (paise === null) continue;
      // A copy, so it keeps the day the dollars were typed and changes no other day.
      items.push({ holdingId: a.id, valuePaise: paise, usd: { cents: u.cents, rateMicros, rateDate }, usdTypedOn: a.lastTypedDate ?? a.lastDate ?? today });
    }
    // Say the rate the accounts actually use, which can be a later one typed by hand.
    if (items.length === 0) return { kind: 'upToDate', rate: kept.size === 1 ? [...kept.values()][0] : null };
    await saveValues(db, member.value, today, items);
    return { kind: 'updated', count: items.length, rateMicros, rateDate };
  } catch (error) {
    return { kind: 'failed', offline: toErrorCode(error) === 'network' };
  }
}
