import type { HoldingRead, LoginMode, RunMode, RunStatus, StepKind, StepStatus, TargetKind } from '@/lib/refresh';
import { CLOSED_WHEN_ABSENT, HOLDING_KINDS, TARGET_HOLDING_KINDS } from '@/lib/refresh';
import { isSecretField, providerById, PROVIDER_CATEGORIES, type SecretField } from '@/lib/providers/registry';
import type { Database } from '@/lib/database.types';
import type { Db } from '@/lib/db/types';
import { typedAccountsToTakeOver } from '@/lib/db/typed-accounts';

/**
 * The refresh's own tables (refresh_runs, refresh_steps), the login caps on
 * provider_logins, one encrypted field of a login, and the holdings a read
 * saves. Every function throws the database's error object as it came (the
 * callers keep only its code), and checks its input first, so nothing but ids,
 * codes, statuses, times and holdings reaches a table.
 *
 * RLS scopes every read and write to the signed-in user: refresh history and
 * logins are owner only, holdings and their values the member's own user only.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERROR_CODE_RE = /^[a-z_]{1,40}$/;
export const MAX_STEP_ORDER = 9999;
/** Most runs listRefreshRuns returns at once. */
export const MAX_LISTED_RUNS = 100;
/** provider_logins' trigger refuses an early raise of a cap with this SQLSTATE. */
export const LOGIN_CAP_COOL_OFF_SQLSTATE = 'PF001';

const RUN_COLUMNS = 'id, record_date, mode, parent_run_id, status, started_at, finished_at';
const STEP_COLUMNS = 'id, run_id, login_id, kind, status, error_code, step_order, retry_of, started_at, finished_at';
const POLICY_COLUMNS = 'id, login_mode_cap, login_cap_reason, login_cap_set_at, login_cap_blocked_until';

/** Thrown when the database refuses to raise a login cap (or end its cool-off) early. */
export class LoginCapCoolOffError extends Error {
  constructor() {
    super('The login cap cannot be raised until its cool-off ends.');
    this.name = 'LoginCapCoolOffError';
    Object.setPrototypeOf(this, LoginCapCoolOffError.prototype);
  }
}

export interface DbRun {
  id: string;
  recordDate: string;
  mode: RunMode;
  parentRunId: string | null;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
}

export interface DbStep {
  id: string;
  runId: string;
  loginId: string;
  kind: StepKind;
  status: StepStatus;
  errorCode: string | null;
  stepOrder: number;
  retryOf: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface NewDbStep {
  id: string;
  runId: string;
  loginId: string;
  kind: StepKind;
  stepOrder: number;
  retryOf: string | null;
  status: StepStatus;
  errorCode: string | null;
  finishedAt: string | null;
}

export interface DbLoginPolicy {
  loginId: string;
  modeCap: LoginMode | null;
  reason: 'security_prompt' | null;
  setAt: string | null;
  blockedUntil: string | null;
}

function checkId(what: string, v: unknown): void {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new Error(`${what} must be a uuid`);
}

function checkDate(what: string, v: unknown): void {
  if (typeof v !== 'string' || !DATE_RE.test(v)) throw new Error(`${what} must be a yyyy-MM-dd date`);
}

function toRun(r: Record<string, unknown>): DbRun {
  return {
    id: r.id as string,
    recordDate: r.record_date as string,
    mode: r.mode as RunMode,
    parentRunId: (r.parent_run_id as string | null) ?? null,
    status: r.status as RunStatus,
    startedAt: r.started_at as string,
    finishedAt: (r.finished_at as string | null) ?? null,
  };
}

function toStep(r: Record<string, unknown>): DbStep {
  return {
    id: r.id as string,
    runId: r.run_id as string,
    loginId: r.login_id as string,
    kind: r.kind as StepKind,
    status: r.status as StepStatus,
    errorCode: (r.error_code as string | null) ?? null,
    stepOrder: r.step_order as number,
    retryOf: (r.retry_of as string | null) ?? null,
    startedAt: (r.started_at as string | null) ?? null,
    finishedAt: (r.finished_at as string | null) ?? null,
  };
}

// ---- runs --------------------------------------------------------------------

export async function createRefreshRun(
  db: Db,
  run: { id: string; recordDate: string; mode: RunMode; parentRunId: string | null; device: string },
): Promise<DbRun> {
  checkId('id', run.id);
  checkDate('recordDate', run.recordDate);
  if ((run.mode === 'retry_failed') !== (run.parentRunId !== null)) throw new Error('only a retry_failed run has a parent');
  if (run.parentRunId !== null) checkId('parentRunId', run.parentRunId);
  const chars = [...run.device].length;
  if (chars < 1 || chars > 100) throw new Error('device must be 1 to 100 characters');
  const { data, error } = await db
    .from('refresh_runs')
    .insert({ id: run.id, record_date: run.recordDate, mode: run.mode, parent_run_id: run.parentRunId, device: run.device })
    .select(RUN_COLUMNS)
    .single();
  if (error) throw error;
  return toRun(data as Record<string, unknown>);
}

export async function getRefreshRun(db: Db, runId: string): Promise<DbRun | null> {
  checkId('runId', runId);
  const { data, error } = await db.from('refresh_runs').select(RUN_COLUMNS).eq('id', runId).maybeSingle();
  if (error) throw error;
  return data ? toRun(data as Record<string, unknown>) : null;
}

/** A day's runs, newest first (ties by id), at most `limit`. The caller's own, by RLS. */
export async function listRefreshRuns(db: Db, recordDate: string, limit: number): Promise<DbRun[]> {
  checkDate('recordDate', recordDate);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LISTED_RUNS) throw new Error('limit out of range');
  const { data, error } = await db
    .from('refresh_runs')
    .select(RUN_COLUMNS)
    .eq('record_date', recordDate)
    .order('started_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(toRun);
}

/** Runs from `sinceDate` on that did not end done, newest first: the Refresh logs list. */
export async function listUnfinishedRefreshRuns(db: Db, sinceDate: string, limit: number): Promise<DbRun[]> {
  checkDate('sinceDate', sinceDate);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LISTED_RUNS) throw new Error('limit out of range');
  const { data, error } = await db
    .from('refresh_runs')
    .select(RUN_COLUMNS)
    .gte('record_date', sinceDate)
    .neq('status', 'done')
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(toRun);
}

export async function updateRefreshRun(db: Db, runId: string, update: { status?: RunStatus; finishedAt?: string | null }): Promise<void> {
  checkId('runId', runId);
  const payload: Record<string, unknown> = {};
  if (update.status !== undefined) payload.status = update.status;
  if (update.finishedAt !== undefined) payload.finished_at = update.finishedAt;
  if (Object.keys(payload).length === 0) throw new Error('nothing to update');
  const { data, error } = await db.from('refresh_runs').update(payload).eq('id', runId).select('id');
  if (error) throw error;
  if (!Array.isArray(data) || data.length !== 1) throw new Error('run not found');
}

// ---- steps -------------------------------------------------------------------

export async function listRefreshSteps(db: Db, runId: string): Promise<DbStep[]> {
  checkId('runId', runId);
  const { data, error } = await db.from('refresh_steps').select(STEP_COLUMNS).eq('run_id', runId).order('step_order', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(toStep);
}

export async function insertRefreshSteps(db: Db, steps: readonly NewDbStep[]): Promise<void> {
  if (steps.length === 0) return;
  const rows = steps.map((s) => {
    checkId('id', s.id);
    checkId('runId', s.runId);
    checkId('loginId', s.loginId);
    if (s.retryOf !== null) checkId('retryOf', s.retryOf);
    if (!Number.isInteger(s.stepOrder) || s.stepOrder < 0 || s.stepOrder > MAX_STEP_ORDER) throw new Error('stepOrder out of range');
    if (s.errorCode !== null && !ERROR_CODE_RE.test(s.errorCode)) throw new Error('errorCode must be a short code');
    const row: Database['public']['Tables']['refresh_steps']['Insert'] = {
      id: s.id,
      run_id: s.runId,
      login_id: s.loginId,
      kind: s.kind,
      step_order: s.stepOrder,
      retry_of: s.retryOf,
      status: s.status,
    };
    if (s.errorCode !== null) row.error_code = s.errorCode;
    if (s.finishedAt !== null) row.finished_at = s.finishedAt;
    return row;
  });
  const { error } = await db.from('refresh_steps').insert(rows);
  if (error) throw error;
}

export async function updateRefreshStep(
  db: Db,
  stepId: string,
  update: { status?: StepStatus; errorCode?: string | null; startedAt?: string | null; finishedAt?: string | null },
): Promise<void> {
  checkId('stepId', stepId);
  if (update.errorCode != null && !ERROR_CODE_RE.test(update.errorCode)) throw new Error('errorCode must be a short code');
  const payload: Record<string, unknown> = {};
  if (update.status !== undefined) payload.status = update.status;
  if (update.errorCode !== undefined) payload.error_code = update.errorCode;
  if (update.startedAt !== undefined) payload.started_at = update.startedAt;
  if (update.finishedAt !== undefined) payload.finished_at = update.finishedAt;
  if (Object.keys(payload).length === 0) throw new Error('nothing to update');
  const { data, error } = await db.from('refresh_steps').update(payload).eq('id', stepId).select('id');
  if (error) throw error;
  if (!Array.isArray(data) || data.length !== 1) throw new Error('step not found');
}

// ---- login caps ----------------------------------------------------------------

const MODES: readonly (LoginMode | null)[] = ['user_types', 'autofill', 'auto', null];

/** One login's cap, or null when the login does not exist or is not the caller's (RLS). */
export async function getLoginPolicy(db: Db, loginId: string): Promise<DbLoginPolicy | null> {
  checkId('loginId', loginId);
  const { data, error } = await db.from('provider_logins').select(POLICY_COLUMNS).eq('id', loginId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return {
    loginId: r.id as string,
    modeCap: (r.login_mode_cap as LoginMode | null) ?? null,
    reason: (r.login_cap_reason as 'security_prompt' | null) ?? null,
    setAt: (r.login_cap_set_at as string | null) ?? null,
    blockedUntil: (r.login_cap_blocked_until as string | null) ?? null,
  };
}

/**
 * Writes one login's cap. The database lets anyone lower a cap and refuses a raise inside the
 * cool-off (SQLSTATE PF001), thrown here as LoginCapCoolOffError.
 */
export async function setLoginPolicy(db: Db, loginId: string, p: Omit<DbLoginPolicy, 'loginId'>): Promise<void> {
  checkId('loginId', loginId);
  if (!MODES.includes(p.modeCap)) throw new Error('modeCap is not a login mode');
  if (p.reason !== null && p.reason !== 'security_prompt') throw new Error('reason must be security_prompt or null');
  if ((p.reason === null) !== (p.setAt === null)) throw new Error('reason and setAt go together');
  const { data, error } = await db
    .from('provider_logins')
    .update({ login_mode_cap: p.modeCap, login_cap_reason: p.reason, login_cap_set_at: p.setAt, login_cap_blocked_until: p.blockedUntil })
    .eq('id', loginId)
    .select('id');
  if (error) throw (error as { code?: unknown }).code === LOGIN_CAP_COOL_OFF_SQLSTATE ? new LoginCapCoolOffError() : error;
  if (!Array.isArray(data) || data.length !== 1) throw new Error('login not found');
}

// ---- logins and secrets ----------------------------------------------------------

export interface RefreshLoginRow {
  id: string;
  provider: string;
  label: string;
  memberId: string;
  loginMode: LoginMode;
}

/** The signed-in user's logins, in Settings order. Never selects a secret. */
export async function listRefreshLogins(db: Db, userId: string): Promise<RefreshLoginRow[]> {
  checkId('userId', userId);
  const { data, error } = await db
    .from('provider_logins')
    .select('id, provider, label, member_id, login_mode, sort_order, created_at')
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    provider: r.provider as string,
    label: r.label as string,
    memberId: r.member_id as string,
    // The column is not null and checked (supabase/DB_Setup.sql); an unknown value reads as typing.
    loginMode: MODES.includes(r.login_mode as LoginMode) && r.login_mode !== null ? (r.login_mode as LoginMode) : 'user_types',
  }));
}

/** The caller's own active membership id, or null (signed out, no family). */
export async function ownMemberId(db: Db, userId: string): Promise<string | null> {
  checkId('userId', userId);
  const { data, error } = await db
    .from('family_members')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .limit(2);
  if (error) throw error;
  const rows = (data ?? []) as { id: string }[];
  // One family per person: two active rows is a state this app does not guess through.
  return rows.length === 1 ? rows[0].id : null;
}

/**
 * One encrypted field of one login, read only at the moment the Android host types it. Null when
 * the row is missing. The ciphertext never leaves this call except into the vault's decrypt.
 */
export async function getLoginSecretField(db: Db, loginId: string, field: SecretField): Promise<{ ct: unknown; iv: unknown } | null> {
  checkId('loginId', loginId);
  if (!isSecretField(field)) throw new Error('not a secret field');
  const { data, error } = await db.from('provider_login_secrets').select('ct, iv').eq('login_id', loginId).eq('field', field).maybeSingle();
  if (error) throw error;
  return data ? (data as { ct: unknown; iv: unknown }) : null;
}

// ---- holdings ----------------------------------------------------------------

/** The stored holdings.ref: the provider id, then the adapter's own ref (`hdfc.1234`). */
export function storedRef(provider: string, ref: string): string {
  return `${provider}.${ref}`;
}

const STORED_REF_RE = /^[A-Za-z0-9._-]{1,40}$/;

/**
 * The value categories a provider's reader may save: the ones it is offered under in the registry,
 * less those it leaves to be typed in (typedCategories), or none for an unknown id.
 */
function providerCovers(provider: string): Set<string> {
  const p = providerById(provider);
  if (!p) return new Set();
  const typed = new Set(p.typedCategories ?? []);
  return new Set(PROVIDER_CATEGORIES.filter((c) => p.categories.includes(c.id) && !typed.has(c.id)).flatMap((c) => c.covers));
}

/** Rows asked for per page when listing a login's positions, and the most pages (as lib/db/typed-accounts.ts pages). */
const PAGE_ROWS = 1000;
const MAX_PAGES = 20;

/** Ids per `.in()` filter, so a long history of sold securities never makes one request too long. */
const IN_CHUNK = 100;

function chunks<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/**
 * The login's earlier positions (CLOSED_WHEN_ABSENT kinds) that this read does not show and that
 * are still open: they were sold or matured. Only kinds the target may return and the provider is
 * offered for, only this login's own holdings, and only when the read saved at least one holding
 * (an empty read proves nothing, so it closes nothing). Runs before anything is written.
 *
 * Every save of a login runs this, and a save for a day before the login's latest saved day (over
 * all its positions, shown or not) is refused, so a position that is still open has a value on
 * that latest day: on it the position was either shown (a value) or closed (a 0). Reading only
 * that day keeps the value reads to one row per position, never a page of history that a row cap
 * could cut short.
 */
async function positionsGone(db: Db, own: string, w: HoldingsWrite, seen: ReadonlySet<string>, covers: ReadonlySet<string>): Promise<string[]> {
  const kinds = CLOSED_WHEN_ABSENT.filter((k) => TARGET_HOLDING_KINDS[w.target].includes(k) && covers.has(HOLDING_KINDS[k]));
  if (kinds.length === 0 || w.holdings.length === 0) return [];
  // Every position this login ever had, a page at a time until a page comes back empty, so a row
  // cap of any size never cuts the list. Bounded, so a reply that never ends refuses the save.
  const rows: { id: string; category: string; kind: string; ref: string | null }[] = [];
  for (let pages = 0; ; pages += 1) {
    if (pages >= MAX_PAGES) throw new Error('too many earlier positions to check');
    const { data, error } = await db
      .from('holdings')
      .select('id, category, kind, ref')
      .eq('member_id', own)
      .eq('provider_login_id', w.loginId)
      .in('kind', [...kinds])
      .order('id')
      .range(rows.length, rows.length + PAGE_ROWS - 1);
    if (error) throw error;
    const page = (data ?? []) as typeof rows;
    if (page.length === 0) break;
    rows.push(...page);
  }
  const mine = rows.filter((r) => (kinds as readonly string[]).includes(r.kind) && typeof r.ref === 'string' && r.ref.startsWith(`${w.provider}.`));
  if (mine.length === 0) return [];
  let last = '';
  for (const part of chunks(mine.map((r) => r.id), IN_CHUNK)) {
    const r = await db.from('holding_values').select('value_date').eq('member_id', own).in('holding_id', part).order('value_date', { ascending: false }).limit(1);
    if (r.error) throw r.error;
    const d = ((r.data ?? []) as { value_date: string }[])[0]?.value_date;
    if (typeof d === 'string' && d > last) last = d;
  }
  // The reasoning above needs this login's days saved in order. A day before one already saved
  // (another device with its clock behind) is refused, so the order always holds.
  if (last > w.recordDate) throw new Error('a later day is already saved for this login');
  const ids = mine.filter((r) => !seen.has(`${r.category}|${r.kind}|${r.ref}`)).map((r) => r.id);
  if (!last || ids.length === 0) return [];
  const open: string[] = [];
  for (const part of chunks(ids, IN_CHUNK)) {
    const r = await db.from('holding_values').select('holding_id, value_paise').eq('member_id', own).eq('value_date', last).in('holding_id', part);
    if (r.error) throw r.error;
    for (const v of (r.data ?? []) as { holding_id: string; value_paise: number }[]) if (Number(v.value_paise) !== 0) open.push(v.holding_id);
  }
  return open;
}

/** The login reads for a member that is not the caller's own active one: nothing was sent. */
export class NotOwnMemberError extends Error {
  constructor() {
    super('not your own member');
    this.name = 'NotOwnMemberError';
  }
}

export interface HoldingsWrite {
  loginId: string;
  /** The member the login reads for (provider_logins.member_id). Must be the caller's own. */
  loginMemberId: string;
  provider: string;
  /** Shown in the holding label, from the registry (HDFC Bank). */
  providerName: string;
  recordDate: string;
  target: TargetKind;
  holdings: readonly HoldingRead[];
}

/**
 * Saves one target's holdings for the signed-in person only: each holdings row (made or kept, by
 * member, category, kind and ref), then that day's values in one save_holding_values call. The
 * same call saves a 0 for each of the person's typed accounts of this provider in the categories
 * it saved (typedAccountsToTakeOver), so a reader takes them over without changing a day before
 * this one, and a 0 for each of this login's earlier positions the read no longer shows
 * (positionsGone), and either all of it lands or none of it does. A holding outside the
 * categories the registry offers the provider for refuses the whole save. There
 * is no member parameter. The member is the caller's own active membership, read here, and a login
 * that reads for anyone else is refused before anything is sent (NotOwnMemberError). RLS and the
 * RPC check it again on the server. Returns the number of values saved.
 */
export async function saveMyHoldings(db: Db, userId: string, w: HoldingsWrite): Promise<number> {
  checkId('loginId', w.loginId);
  checkId('loginMemberId', w.loginMemberId);
  checkDate('recordDate', w.recordDate);
  const own = await ownMemberId(db, userId);
  if (own === null || own !== w.loginMemberId) throw new NotOwnMemberError();
  if (w.holdings.length === 0) return 0;
  // Only categories the registry offers this provider for: a reader never saves outside them.
  const covers = providerCovers(w.provider);
  if (w.holdings.some((h) => !covers.has(HOLDING_KINDS[h.kind]))) throw new Error('holding outside the provider categories');
  // Positions this read no longer shows, found before anything is written, so a refusal writes nothing.
  const seen = new Set(w.holdings.map((h) => `${HOLDING_KINDS[h.kind]}|${h.kind}|${storedRef(w.provider, h.ref)}`));
  const gone = await positionsGone(db, own, w, seen, covers);
  const rows = w.holdings.map((h) => {
    const ref = storedRef(w.provider, h.ref);
    if (!STORED_REF_RE.test(ref)) throw new Error('holding ref too long');
    const row: Database['public']['Tables']['holdings']['Insert'] = {
      member_id: own,
      provider_login_id: w.loginId,
      category: HOLDING_KINDS[h.kind],
      kind: h.kind,
      label: `${w.providerName} ${h.label.toLowerCase()} ${h.ref}`.slice(0, 200),
      ref,
      maturity_date: h.maturityDate ?? null,
    };
    return row;
  });
  const up = await db
    .from('holdings')
    .upsert(rows, { onConflict: 'member_id,category,kind,ref' })
    .select('id, category, kind, ref');
  if (up.error) throw up.error;
  const ids = new Map<string, string>();
  for (const r of (up.data ?? []) as { id: string; category: string; kind: string; ref: string }[]) {
    ids.set(`${r.category}|${r.kind}|${r.ref}`, r.id);
  }
  const values = w.holdings.map((h) => {
    const id = ids.get(`${HOLDING_KINDS[h.kind]}|${h.kind}|${storedRef(w.provider, h.ref)}`);
    if (!id) throw new Error('holding not returned');
    return {
      holding_id: id,
      value_paise: h.valuePaise,
      units: h.units ?? null,
      price_micros: h.priceMicros ?? null,
    };
  });
  // A position this login showed before and no longer shows was sold or matured: a 0 on this day.
  for (const id of gone) values.push({ holding_id: id, value_paise: 0, units: 0, price_micros: null });
  // A typed account of this provider in a category this read saved is taken over: a 0 on this day,
  // in the same save, so it stops counting from today and its earlier days stay as they were.
  const categories = [...new Set(w.holdings.map((h) => HOLDING_KINDS[h.kind]))];
  const takeOver = await typedAccountsToTakeOver(db, own, w.provider, categories);
  for (const id of takeOver) values.push({ holding_id: id, value_paise: 0, units: null, price_micros: null });
  const { data, error } = await db.rpc('save_holding_values', {
    p_member: own,
    p_date: w.recordDate,
    p_values: values,
    p_source: 'refresh',
  });
  if (error) throw error;
  return typeof data === 'number' ? data : values.length;
}
