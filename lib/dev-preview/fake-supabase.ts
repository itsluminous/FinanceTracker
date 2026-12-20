/**
 * DEV AND TEST ONLY. An in-memory stand-in for the parts of supabase-js the
 * app uses: auth (password sign-in and sign-up), from(...) queries on
 * families, family_members, category_values, holdings and holding_values,
 * and the schema's RPCs. It
 * makes no network call and holds only made-up data.
 *
 * The owner-only tables (vault_keys, provider_logins, provider_login_secrets)
 * and holdings are held too, with their owner rules and column checks, so the
 * vault and Accounts screens can be driven with made-up logins.
 *
 * It copies the schema's rules closely enough to drive every screen: what a
 * user may read, the membership guards (accept, decline, leave, admin
 * changes), one active family per user, at least one admin, and linking an
 * invitation to an account by its confirmed email. It is not the database.
 * The real rules are in supabase/DB_Setup.sql and its static tests.
 *
 * The app reaches it only through lib/dev-preview/fake-browser-client.ts,
 * which next.config.ts aliases in under `npm run dev:preview`.
 */
import { carryForward, type CarryHoldingRow } from './carry-forward';
import type { CategoryKey, MemberLevel, MemberStatus, ValueSource } from '@/lib/database.types';
import { CATEGORIES } from '@/lib/categories';

type Row = Record<string, unknown>;

export interface FakeUser {
  id: string;
  email: string;
  password: string;
  confirmed: boolean;
}
interface FamilyRow {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
interface MemberRow {
  id: string;
  family_id: string;
  invited_email: string | null;
  user_id: string | null;
  accepted_user_id: string | null;
  display_name: string;
  level: MemberLevel;
  status: MemberStatus;
  legacy_profile_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}
interface ValueRow {
  id: string;
  member_id: string;
  value_date: string;
  category: CategoryKey;
  value_paise: number;
  source: ValueSource;
  created_at: string;
  updated_at: string;
}
interface HoldingRow {
  id: string;
  member_id: string;
  category: CategoryKey;
  kind: string;
  label: string;
  ref?: string | null;
  provider_login_id?: string | null;
  maturity_date?: string | null;
  created_at: string;
}
interface HoldingValueRow {
  id: string;
  holding_id: string;
  member_id: string;
  value_date: string;
  value_paise: number;
  usd_cents?: number | null;
  fx_rate_micros?: number | null;
  fx_rate_date?: string | null;
  usd_typed_on?: string | null;
  source: 'manual' | 'refresh' | 'import' | 'migrated';
  created_at: string;
  updated_at: string;
}
export interface FakeState {
  users: FakeUser[];
  sessionUserId: string | null;
  families: FamilyRow[];
  family_members: MemberRow[];
  category_values: ValueRow[];
  /** Owner-only rows. Optional, so a seed from before they existed still loads. */
  vault_keys?: Row[];
  provider_logins?: Row[];
  provider_login_secrets?: Row[];
  /** Accounts that a bank refresh or a statement fills in. Optional so older seeds still load. */
  holdings?: HoldingRow[];
  holding_values?: HoldingValueRow[];
  /** When true, every call fails as if the network were down. */
  offline: boolean;
  /** Preview only: every answer waits this long, to show loading states. */
  latencyMs?: number;
  /** Preview only: these RPCs fail with a server error, to show error states. */
  failRpc?: string[];
  /** Preview only: reads of category_values and holding_values for these dates fail, to show a day that cannot load. */
  failDates?: string[];
  seq: number;
}

export interface FakeStorage {
  load(): FakeState | null;
  save(state: FakeState): void;
}

export function memoryStorage(initial?: FakeState): FakeStorage {
  let current = initial ? structuredClone(initial) : null;
  return {
    load: () => (current ? structuredClone(current) : null),
    save: (state) => {
      current = structuredClone(state);
    },
  };
}

type PgError = { code: string; message: string; details: null; hint: null };
type Result = { data: unknown; error: PgError | null };

const pgError = (code: string, message: string): PgError => ({ code, message, details: null, hint: null });
const NOW = '2026-12-13T09:00:00.000Z';

function uuid(state: FakeState): string {
  state.seq += 1;
  return `00000000-0000-4000-8000-${state.seq.toString(16).padStart(12, '0')}`;
}

class Rejected extends Error {
  constructor(readonly pg: PgError) {
    super(pg.message);
  }
}

function networkError(): TypeError {
  return new TypeError('Failed to fetch');
}

type Filter = (row: Row) => boolean;
type QueryOp = 'select' | 'insert' | 'update' | 'delete' | 'upsert';

/** The tables only their owner may read or write (RLS: auth.uid() = user_id). */
const OWNER_TABLES = ['vault_keys', 'provider_logins', 'provider_login_secrets'] as const;
const isOwnerTable = (table: string) => (OWNER_TABLES as readonly string[]).includes(table);
const HEX_RE = /^\\x([0-9a-f]{2})*$/i;
const byteLength = (v: unknown) => (typeof v === 'string' && HEX_RE.test(v) ? (v.length - 2) / 2 : -1);

/** A thenable query in the shape supabase-js returns. */
class FakeQuery implements PromiseLike<Result> {
  private filters: Filter[] = [];
  /** The eq('value_date', ...) filter, kept so the preview can fail a chosen day. */
  private valueDate: string | null = null;
  private orderBy: { column: string; ascending: boolean } | null = null;
  private max: number | null = null;
  private skip = 0;
  private returning: string | null = null;
  private single: 'maybe' | 'one' | null = null;

  constructor(
    private readonly fake: FakeSupabase,
    private readonly table: string,
    private readonly op: QueryOp,
    private readonly payload: Row | Row[] | null,
    columns: string | null,
  ) {
    if (op === 'select') this.returning = columns ?? '*';
  }

  select(columns = '*') {
    this.returning = columns;
    return this;
  }
  eq(column: string, value: unknown) {
    if (column === 'value_date' && typeof value === 'string') this.valueDate = value;
    this.filters.push((row) => row[column] === value);
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push((row) => row[column] !== value);
    return this;
  }
  is(column: string, value: null | boolean) {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  in(column: string, values: readonly unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  gte(column: string, value: string) {
    this.filters.push((row) => String(row[column]) >= value);
    return this;
  }
  lte(column: string, value: string) {
    if (column === 'value_date') this.valueDate = value;
    this.filters.push((row) => String(row[column]) <= value);
    return this;
  }
  lt(column: string, value: string) {
    this.filters.push((row) => String(row[column]) < value);
    return this;
  }
  range(from: number, to: number) {
    this.skip = from;
    this.max = to - from + 1;
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }
  maybeSingle() {
    this.single = 'maybe';
    return this;
  }

  then<A = Result, B = never>(
    onFulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return this.fake
      .wait()
      .then(() => this.fake.runQuery(this.table, this.op, this.payload, this.filters, {
        order: this.orderBy,
        limit: this.max,
        offset: this.skip,
        returning: this.returning,
        single: this.single,
        valueDate: this.valueDate,
      }))
      .then(onFulfilled, onRejected);
  }
}

type AuthListener = (event: string, session: unknown) => void;

/** Rows PostgREST returns per call by default. */
const API_MAX_ROWS = 1000;

/** An RPC call that can be ordered and ranged before it is awaited, as in supabase-js. */
interface FakeRpc extends PromiseLike<Result> {
  order(column: string, options?: { ascending?: boolean }): FakeRpc;
  range(from: number, to: number): FakeRpc;
}

export class FakeSupabase {
  private listeners = new Set<AuthListener>();

  constructor(private readonly storage: FakeStorage, private readonly seed: () => FakeState) {}

  // ---------------------------------------------------------------- state
  private read(): FakeState {
    return this.storage.load() ?? this.seed();
  }
  private write(state: FakeState) {
    this.storage.save(state);
  }
  /** Run a change on a copy. A rejection leaves the stored state as it was, like a rolled back transaction. */
  private transact<T>(change: (state: FakeState) => T): T {
    const state = this.read();
    if (state.offline) throw networkError();
    const result = change(state);
    this.write(state);
    return result;
  }
  snapshot(): FakeState {
    return this.read();
  }
  /** The preview's slow answers: resolves after latencyMs, at once when it is not set. */
  wait(): Promise<void> {
    const ms = this.read().latencyMs ?? 0;
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
  }
  /** Change the preview knobs without touching the data or the session. */
  configure(knobs: Pick<FakeState, 'latencyMs' | 'failRpc' | 'failDates'>) {
    const state = this.read();
    state.latencyMs = knobs.latencyMs;
    state.failRpc = knobs.failRpc;
    state.failDates = knobs.failDates;
    this.write(state);
  }
  reset(state: FakeState) {
    this.write(structuredClone(state));
  }

  // ---------------------------------------------------------------- auth
  private userObject(user: FakeUser) {
    return {
      id: user.id,
      email: user.email,
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: {},
      user_metadata: {},
      created_at: NOW,
    };
  }
  private sessionFor(user: FakeUser) {
    return {
      access_token: `preview-${user.id}`,
      refresh_token: 'preview',
      token_type: 'bearer',
      expires_in: 3600,
      user: this.userObject(user),
    };
  }
  private emit(event: string, session: unknown) {
    for (const listener of this.listeners) setTimeout(() => listener(event, session), 0);
  }
  private sessionUser(state: FakeState): FakeUser | null {
    return state.users.find((u) => u.id === state.sessionUserId) ?? null;
  }

  readonly auth = {
    getUser: async () => {
      const state = this.read();
      if (state.offline) throw networkError();
      const user = this.sessionUser(state);
      return user
        ? { data: { user: this.userObject(user) }, error: null }
        : { data: { user: null }, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!' } };
    },
    getSession: async () => {
      const state = this.read();
      const user = this.sessionUser(state);
      return { data: { session: user ? this.sessionFor(user) : null }, error: null };
    },
    signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
      const state = this.read();
      if (state.offline) {
        return { data: { user: null, session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } };
      }
      const user = state.users.find((u) => u.email === email.trim().toLowerCase());
      if (!user || user.password !== password) {
        return { data: { user: null, session: null }, error: { name: 'AuthApiError', message: 'Invalid login credentials', status: 400 } };
      }
      if (!user.confirmed) {
        return { data: { user: null, session: null }, error: { name: 'AuthApiError', message: 'Email not confirmed', status: 400 } };
      }
      state.sessionUserId = user.id;
      this.write(state);
      const session = this.sessionFor(user);
      this.emit('SIGNED_IN', session);
      return { data: { user: session.user, session }, error: null };
    },
    /**
     * Confirm email is on, as in the live project: no session comes back. The
     * preview treats the confirmation link as already opened, so the account
     * can sign in at once, and the sign-up trigger links its invitations.
     */
    signUp: async ({ email, password }: { email: string; password: string }) => {
      const state = this.read();
      if (state.offline) {
        return { data: { user: null, session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } };
      }
      const address = email.trim().toLowerCase();
      const existing = state.users.find((u) => u.email === address);
      if (existing) {
        // Supabase answers the same way for a taken email, so it leaks nothing.
        return { data: { user: { ...this.userObject(existing), id: uuid(state) }, session: null }, error: null };
      }
      const user: FakeUser = { id: uuid(state), email: address, password, confirmed: true };
      state.users.push(user);
      for (const row of state.family_members) {
        if (row.invited_email === address && row.status === 'invited' && row.user_id === null && row.deleted_at === null) {
          row.user_id = user.id;
        }
      }
      this.write(state);
      return { data: { user: this.userObject(user), session: null }, error: null };
    },
    signOut: async () => {
      const state = this.read();
      state.sessionUserId = null;
      this.write(state);
      this.emit('SIGNED_OUT', null);
      return { error: null };
    },
    onAuthStateChange: (listener: AuthListener) => {
      this.listeners.add(listener);
      const state = this.read();
      const user = this.sessionUser(state);
      setTimeout(() => listener('INITIAL_SESSION', user ? this.sessionFor(user) : null), 0);
      return { data: { subscription: { unsubscribe: () => this.listeners.delete(listener) } } };
    },
  };

  // ---------------------------------------------------------------- rules
  private activeRow(state: FakeState, uid: string | null, familyId?: string): MemberRow | undefined {
    if (!uid) return undefined;
    return state.family_members.find(
      (m) => m.user_id === uid && m.status === 'active' && m.deleted_at === null && (!familyId || m.family_id === familyId),
    );
  }
  private isMember(state: FakeState, uid: string | null, familyId: string) {
    return this.activeRow(state, uid, familyId) !== undefined;
  }
  private isAdmin(state: FakeState, uid: string | null, familyId: string) {
    return this.activeRow(state, uid, familyId)?.level === 'admin';
  }
  private isInvitee(state: FakeState, uid: string | null, familyId: string) {
    return state.family_members.some(
      (m) => m.family_id === familyId && m.user_id === uid && uid !== null && m.status === 'invited' && m.deleted_at === null,
    );
  }
  private canSee(state: FakeState, uid: string | null, table: string, row: Row): boolean {
    if (table === 'families') {
      const id = row.id as string;
      return this.isMember(state, uid, id) || this.isInvitee(state, uid, id);
    }
    if (table === 'family_members') {
      return (uid !== null && row.user_id === uid) || this.isMember(state, uid, row.family_id as string);
    }
    if (table === 'category_values' || table === 'holdings' || table === 'holding_values') {
      const target = state.family_members.find((m) => m.id === row.member_id && m.deleted_at === null);
      return !!target && this.isMember(state, uid, target.family_id);
    }
    if (isOwnerTable(table)) return uid !== null && row.user_id === uid;
    return false;
  }
  private linkByEmail(state: FakeState, row: MemberRow) {
    if (row.status === 'placeholder') {
      Object.assign(row, { user_id: null, accepted_user_id: null, invited_email: null, level: 'member' });
      return;
    }
    if (row.status === 'active') row.accepted_user_id = row.user_id;
    if (row.status === 'invited' && row.invited_email) {
      if (row.accepted_user_id) {
        row.user_id = row.accepted_user_id;
      } else {
        const user = state.users.find((u) => u.email === row.invited_email && u.confirmed);
        row.user_id = user?.id ?? null;
      }
    }
  }
  /** The deferred count checks of check_family_member_counts. */
  private checkCounts(state: FakeState) {
    const active = state.family_members.filter((m) => m.status === 'active' && m.deleted_at === null && m.user_id);
    const perUser = new Map<string, number>();
    for (const m of active) perUser.set(m.user_id as string, (perUser.get(m.user_id as string) ?? 0) + 1);
    if ([...perUser.values()].some((n) => n > 1)) {
      throw new Rejected(pgError('23505', 'You are already in a family. Leave it before you join another one.'));
    }
    for (const family of state.families) {
      const members = state.family_members.filter((m) => m.family_id === family.id && m.deleted_at === null);
      if (members.length > 0 && !members.some((m) => m.status === 'active' && m.level === 'admin')) {
        throw new Rejected(pgError('23514', 'A family needs at least one admin.'));
      }
    }
  }
  /** guard_family_member_update, in short. */
  private guardUpdate(state: FakeState, uid: string, before: MemberRow, after: MemberRow) {
    const deny = (message: string) => {
      throw new Rejected(pgError('42501', message));
    };
    if (after.family_id !== before.family_id || after.id !== before.id) deny('A membership cannot move to another family.');
    if (this.isAdmin(state, uid, before.family_id)) {
      if (after.user_id && after.user_id !== before.user_id) deny('Only the invitee can link a membership to their account.');
      if (after.status === 'active' && before.status !== 'active' && after.user_id !== uid) {
        deny('Only the person invited can accept this invitation.');
      }
      return;
    }
    if (before.user_id !== uid || before.deleted_at) deny('You can only change your own membership.');
    const sameDetails =
      after.display_name === before.display_name &&
      after.level === before.level &&
      after.invited_email === before.invited_email &&
      after.deleted_at === null;
    if (before.status === 'invited' && (after.status === 'active' || after.status === 'declined') && after.user_id === uid && sameDetails) {
      return;
    }
    if (before.status === 'active' && after.status === 'placeholder' && after.user_id === null && after.invited_email === null) {
      return;
    }
    deny('You can accept, decline or leave. Ask an admin for other changes.');
  }

  // ---------------------------------------------------------------- queries
  from(table: string) {
    return {
      select: (columns?: string) => new FakeQuery(this, table, 'select', null, columns ?? '*'),
      insert: (row: Row | Row[]) => new FakeQuery(this, table, 'insert', row, null),
      update: (changes: Row) => new FakeQuery(this, table, 'update', changes, null),
      delete: () => new FakeQuery(this, table, 'delete', null, null),
      upsert: (rows: Row | Row[]) => new FakeQuery(this, table, 'upsert', rows, null),
    };
  }

  /** Checks an account password without touching this tab's session (the app lock's fallback). */
  checkPassword(email: string, password: string): boolean {
    const state = this.read();
    if (state.offline) throw networkError();
    const user = state.users.find((u) => u.email === email.trim().toLowerCase());
    return !!user && user.confirmed && user.password === password;
  }

  private project(state: FakeState, uid: string | null, row: Row, columns: string): Row {
    if (columns.trim() === '*') return { ...row };
    const out: Row = {};
    for (const part of columns.split(/,(?![^(]*\))/).map((c) => c.trim()).filter(Boolean)) {
      const embed = /^(\w+)\(([^)]*)\)$/.exec(part);
      if (embed && embed[1] === 'holdings') {
        const holding = (state.holdings ?? []).find((h) => h.id === row.holding_id);
        out.holdings = holding ? this.project(state, uid, holding as unknown as Row, embed[2]) : null;
      } else if (embed && embed[1] === 'families') {
        const family = state.families.find((f) => f.id === row.family_id);
        out.families = family && this.canSee(state, uid, 'families', family as unknown as Row)
          ? this.project(state, uid, family as unknown as Row, embed[2])
          : null;
      } else {
        out[part] = row[part];
      }
    }
    return out;
  }

  runQuery(
    table: string,
    op: QueryOp,
    payload: Row | Row[] | null,
    filters: Filter[],
    options: {
      order: { column: string; ascending: boolean } | null;
      limit: number | null;
      offset?: number;
      returning: string | null;
      single: 'maybe' | 'one' | null;
      valueDate?: string | null;
    },
  ): Result {
    try {
      return this.transact((state) => {
        const uid = state.sessionUserId;
        if (!uid) throw new Rejected(pgError('42501', 'permission denied'));
        if (isOwnerTable(table) || table === 'holdings') {
          const store = state as unknown as Record<string, Row[] | undefined>;
          store[table] ??= [];
        }
        // A seed without holdings reads them as none. The preview has no refresh runs (refresh
        // runs in the Android app), so they read as none too.
        const readsAsNone = ['holdings', 'holding_values', 'refresh_runs', 'refresh_steps'].includes(table) && op === 'select';
        const rows = (state as unknown as Record<string, Row[]>)[table] ?? (readsAsNone ? [] : undefined);
        if (!rows) throw new Rejected(pgError('42P01', 'unknown table'));
        if (
          op === 'select' &&
          options.valueDate &&
          (table === 'category_values' || table === 'holding_values') &&
          state.failDates?.includes(options.valueDate)
        ) {
          throw new Rejected(pgError('XX000', 'preview failure'));
        }
        let touched: Row[];
        if (op === 'select') {
          touched = rows.filter((r) => this.canSee(state, uid, table, r) && filters.every((f) => f(r)));
        } else if (isOwnerTable(table)) {
          touched = this.ownerWrite(state, uid, table, op, payload, filters);
        } else if (table === 'holdings' && (op === 'insert' || op === 'delete' || op === 'upsert')) {
          touched = this.holdingsWrite(state, uid, op, payload, filters);
        } else if (op === 'insert' && !Array.isArray(payload)) {
          touched = [this.insert(state, uid, table, payload as Row)];
        } else if (op === 'update') {
          touched = this.update(state, uid, table, payload as Row, filters);
        } else {
          throw new Rejected(pgError('42501', 'permission denied'));
        }
        if (options.order) {
          const { column, ascending } = options.order;
          touched = [...touched].sort((a, b) => {
            const x = String(a[column]);
            const y = String(b[column]);
            return (x < y ? -1 : x > y ? 1 : 0) * (ascending ? 1 : -1);
          });
        }
        const offset = options.offset ?? 0;
        if (options.limit !== null) touched = touched.slice(offset, offset + options.limit);
        else if (offset > 0) touched = touched.slice(offset);
        if (options.returning === null) return { data: null, error: null };
        const visible = touched
          .filter((r) => this.canSee(state, uid, table, r))
          .map((r) => this.project(state, uid, r, options.returning as string));
        if (options.single) return { data: visible[0] ?? null, error: null };
        return { data: visible, error: null };
      });
    } catch (error) {
      if (error instanceof Rejected) return { data: null, error: error.pg };
      throw error;
    }
  }

  private insert(state: FakeState, uid: string, table: string, payload: Row): Row {
    if (table !== 'family_members') throw new Rejected(pgError('42501', 'permission denied'));
    const familyId = payload.family_id as string;
    if (!this.isAdmin(state, uid, familyId)) throw new Rejected(pgError('42501', 'Only a family admin can add members.'));
    if (payload.user_id) throw new Rejected(pgError('42501', 'Invite people by email.'));
    const status = (payload.status as MemberStatus) ?? 'invited';
    if (status !== 'invited' && status !== 'placeholder') throw new Rejected(pgError('42501', 'A new member starts as invited.'));
    const email = typeof payload.invited_email === 'string' ? payload.invited_email.trim().toLowerCase() : null;
    if (email && state.family_members.some((m) => m.family_id === familyId && m.invited_email === email && !m.deleted_at)) {
      throw new Rejected(pgError('23505', 'duplicate key value violates unique constraint'));
    }
    const row: MemberRow = {
      id: uuid(state),
      family_id: familyId,
      invited_email: email,
      user_id: null,
      accepted_user_id: null,
      display_name: String(payload.display_name ?? '').trim(),
      level: (payload.level as MemberLevel) ?? 'member',
      status,
      legacy_profile_id: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
    };
    this.linkByEmail(state, row);
    state.family_members.push(row);
    this.checkCounts(state);
    return row as unknown as Row;
  }

  private update(state: FakeState, uid: string, table: string, changes: Row, filters: Filter[]): Row[] {
    if (table === 'families') {
      const targets = state.families.filter(
        (f) => this.isAdmin(state, uid, f.id) && filters.every((fn) => fn(f as unknown as Row)),
      );
      for (const family of targets) family.name = String(changes.name ?? family.name);
      return targets as unknown as Row[];
    }
    if (table !== 'family_members') throw new Rejected(pgError('42501', 'permission denied'));
    const targets = state.family_members.filter(
      (m) =>
        (this.isAdmin(state, uid, m.family_id) || m.user_id === uid) &&
        filters.every((fn) => fn(m as unknown as Row)),
    );
    const updated: Row[] = [];
    for (const row of targets) {
      const before = { ...row };
      const after: MemberRow = { ...row, ...(changes as Partial<MemberRow>) };
      if (typeof after.invited_email === 'string') after.invited_email = after.invited_email.trim().toLowerCase();
      this.guardUpdate(state, uid, before, after);
      if (after.status === 'active' && !after.user_id) after.status = 'placeholder';
      this.linkByEmail(state, after);
      Object.assign(row, after);
      updated.push(row as unknown as Row);
    }
    this.checkCounts(state);
    return updated;
  }

  /**
   * Writes to an owner-only table: RLS (only your own rows), the owner triggers and the column
   * checks of supabase/DB_Setup.sql, in short. Deleting a login removes its secrets, and unlinks
   * its holdings, as the foreign keys do.
   */
  private ownerWrite(state: FakeState, uid: string, table: string, op: QueryOp, payload: Row | Row[] | null, filters: Filter[]): Row[] {
    const store = state as unknown as Record<string, Row[]>;
    const rows = store[table];
    const deny = (code: string, message: string): never => {
      throw new Rejected(pgError(code, message));
    };
    const mine = (r: Row) => r.user_id === uid && filters.every((f) => f(r));
    if (op === 'delete') {
      const gone = rows.filter(mine);
      store[table] = rows.filter((r) => !gone.includes(r));
      if (table === 'provider_logins') {
        const ids = new Set(gone.map((r) => r.id));
        store.provider_login_secrets = (store.provider_login_secrets ?? []).filter((r) => !ids.has(r.login_id));
        for (const h of store.holdings ?? []) if (ids.has(h.provider_login_id)) h.provider_login_id = null;
      }
      return gone;
    }
    const check = (row: Row) => {
      if (row.user_id !== uid) deny('42501', 'new row violates row-level security policy');
      if (table === 'vault_keys') {
        const salt = byteLength(row.salt);
        const wrapped = byteLength(row.wrapped_dek);
        if (row.kdf !== 'pbkdf2-sha256' || typeof row.iterations !== 'number' || row.iterations < 600000) deny('23514', 'check');
        if (salt < 16 || salt > 64 || wrapped < 17 || wrapped > 256 || byteLength(row.wrap_iv) !== 12) deny('23514', 'check');
      }
      if (table === 'provider_logins') {
        if (typeof row.provider !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(row.provider)) deny('23514', 'check');
        const label = typeof row.label === 'string' ? row.label.trim() : '';
        if (label.length < 1 || label.length > 100) deny('23514', 'check');
        // provider_logins.login_mode: not null, one of three (supabase/DB_Setup.sql).
        if (!['user_types', 'autofill', 'auto'].includes(row.login_mode as string)) deny('23514', 'check');
        const member = state.family_members.find((m) => m.id === row.member_id);
        if (!member || member.user_id !== uid || member.status !== 'active' || member.deleted_at) deny('23503', 'owner');
      }
      if (table === 'provider_login_secrets') {
        if (typeof row.field !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(row.field)) deny('23514', 'check');
        const ct = byteLength(row.ct);
        if (ct < 17 || ct > 1024 || byteLength(row.iv) !== 12) deny('23514', 'check');
        if (!(store.provider_logins ?? []).some((l) => l.id === row.login_id && l.user_id === uid)) deny('23503', 'owner');
      }
    };
    const key = (r: Row) => (table === 'vault_keys' ? String(r.user_id) : table === 'provider_login_secrets' ? `${r.login_id}/${r.field}` : String(r.id));
    if (op === 'update') {
      const targets = rows.filter(mine);
      for (const row of targets) {
        // A row stored before the fake applied the column default reads as the database holds it.
        const before = table === 'provider_logins' ? { login_mode: 'user_types', ...row } : row;
        const after = { ...before, ...(payload as Row), user_id: row.user_id };
        check(after);
        Object.assign(row, after);
      }
      return targets;
    }
    const incoming = (Array.isArray(payload) ? payload : [payload as Row]).map((p) => ({ ...p }));
    const out: Row[] = [];
    for (const p of incoming) {
      const row: Row = { created_at: NOW, ...p, user_id: p.user_id ?? uid };
      if (table !== 'vault_keys') row.id ??= uuid(state);
      const existing = rows.find((r) => key(r) === key(row));
      const updatesExisting = !!existing && op === 'upsert';
      // A new provider_logins row takes the table's column defaults (supabase/DB_Setup.sql), so it
      // reads as the real one would; an upsert onto an existing row keeps that row's values.
      if (table === 'provider_logins' && !updatesExisting) {
        row.login_mode ??= 'user_types';
        row.login_mode_cap ??= null;
        row.sort_order ??= 0;
      }
      // Only provider_logins checks the merged row: its login_mode lives on the stored row. Every
      // other table checks the incoming row, as before.
      check(updatesExisting && table === 'provider_logins' ? { ...existing, ...row } : row);
      if (existing && updatesExisting) {
        if (existing.user_id !== uid) deny('42501', 'new row violates row-level security policy');
        Object.assign(existing, row, { id: existing.id, updated_at: NOW });
        out.push(existing);
        continue;
      }
      if (existing) deny('23505', 'duplicate key value violates unique constraint');
      if (table === 'provider_login_secrets' && rows.some((r) => r.login_id === row.login_id && r.iv === row.iv)) deny('23505', 'duplicate iv');
      rows.push(row);
      out.push(row);
    }
    return out;
  }

  // ---------------------------------------------------------------- RPCs
  /**
   * Like supabase-js, an RPC call can be ordered and ranged before it is awaited, and a
   * set-returning RPC gives at most API_MAX_ROWS rows per call, as PostgREST does.
   */
  rpc(name: string, args: Record<string, unknown>): FakeRpc {
    const orders: { column: string; ascending: boolean }[] = [];
    let window: [number, number] | null = null;
    const run = async (): Promise<Result> => {
      const result = await this.runRpc(name, args);
      if (result.error || !Array.isArray(result.data)) return result;
      const rows = [...(result.data as Record<string, unknown>[])];
      rows.sort((x, y) => {
        for (const { column, ascending } of orders) {
          const a = String(x[column] ?? '');
          const b = String(y[column] ?? '');
          if (a !== b) return (a < b ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      const [from, to] = window ?? [0, rows.length - 1];
      return { data: rows.slice(from, Math.min(to + 1, from + API_MAX_ROWS)), error: null };
    };
    const builder: FakeRpc = {
      order: (column: string, options?: { ascending?: boolean }) => {
        orders.push({ column, ascending: options?.ascending !== false });
        return builder;
      },
      range: (from: number, to: number) => {
        window = [from, to];
        return builder;
      },
      then: <A = Result, B = never>(
        resolve?: ((value: Result) => A | PromiseLike<A>) | null,
        reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
      ) => run().then(resolve, reject),
    };
    return builder;
  }

  private async runRpc(name: string, args: Record<string, unknown>): Promise<Result> {
    await this.wait();
    if (this.read().failRpc?.includes(name)) return { data: null, error: pgError('XX000', 'preview failure') };
    try {
      const data = this.transact((state) => {
        const uid = state.sessionUserId;
        if (!uid) throw new Rejected(pgError('28000', 'Sign in first.'));
        switch (name) {
          case 'create_family':
            return this.createFamily(state, uid, args);
          case 'save_category_values':
            return this.saveValues(state, uid, args);
          case 'family_daily_totals':
            return this.totals(state, uid, args);
          case 'save_holding_values':
            return this.saveHoldingValues(state, uid, args);
          case 'claim_placeholder':
            return this.claim(state, uid, args);
          default:
            throw new Rejected(pgError('PGRST202', 'function not found'));
        }
      });
      return { data, error: null };
    } catch (error) {
      if (error instanceof Rejected) return { data: null, error: error.pg };
      throw error;
    }
  }

  private createFamily(state: FakeState, uid: string, args: Record<string, unknown>): string {
    const name = String(args.p_name ?? '').trim();
    const display = String(args.p_display_name ?? '').trim();
    if (name.length < 1 || name.length > 100 || display.length < 1 || display.length > 200) {
      throw new Rejected(pgError('22023', 'Give the family a name.'));
    }
    if (this.activeRow(state, uid)) {
      throw new Rejected(pgError('23505', 'You are already in a family. Leave it before you start a new one.'));
    }
    const familyId = uuid(state);
    state.families.push({ id: familyId, name, created_by: uid, created_at: NOW, updated_at: NOW });
    const email = state.users.find((u) => u.id === uid)?.email ?? null;
    state.family_members.push({
      id: uuid(state),
      family_id: familyId,
      invited_email: email,
      user_id: uid,
      accepted_user_id: uid,
      display_name: display,
      level: 'admin',
      status: 'active',
      legacy_profile_id: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
    });
    return familyId;
  }

  private saveValues(state: FakeState, uid: string, args: Record<string, unknown>): number {
    const member = state.family_members.find((m) => m.id === args.p_member);
    if (!member || member.user_id !== uid || member.status !== 'active' || member.deleted_at) {
      throw new Rejected(pgError('42501', 'You can only save your own values.'));
    }
    const values = args.p_values as Record<string, unknown>;
    let count = 0;
    for (const [key, value] of Object.entries(values ?? {})) {
      if (!(CATEGORIES as readonly string[]).includes(key) || typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Rejected(pgError('22023', 'The values could not be read.'));
      }
      const index = state.category_values.findIndex(
        (v) => v.member_id === member.id && v.value_date === args.p_date && v.category === key,
      );
      // Since the carry-forward migration a 0 is kept as a row, so a cleared category stays cleared.
      if (index >= 0) {
        Object.assign(state.category_values[index], { value_paise: value, source: args.p_source ?? 'manual' });
      } else {
        state.category_values.push({
          id: uuid(state),
          member_id: member.id,
          value_date: String(args.p_date),
          category: key as CategoryKey,
          value_paise: value,
          source: (args.p_source as ValueSource) ?? 'manual',
          created_at: NOW,
          updated_at: NOW,
        });
      }
      count += 1;
    }
    return count;
  }

  private totals(state: FakeState, uid: string, args: Record<string, unknown>) {
    const familyId = args.p_family as string;
    const wanted = args.p_members as string[] | null;
    const memberIds = new Set(
      state.family_members
        .filter((m) => m.family_id === familyId && !m.deleted_at && (!wanted || wanted.includes(m.id)))
        .map((m) => m.id),
    );
    // As in the schema: each holding and category is carried forward until it is replaced.
    const holdingRows: CarryHoldingRow[] = [];
    for (const v of state.holding_values ?? []) {
      const holding = (state.holdings ?? []).find((h) => h.id === v.holding_id);
      if (!holding || !memberIds.has(v.member_id) || (args.p_to && v.value_date > String(args.p_to))) continue;
      if (!this.canSee(state, uid, 'holding_values', v as unknown as Row)) continue;
      holdingRows.push({ holding_id: v.holding_id, member_id: v.member_id, category: holding.category, value_date: v.value_date, value_paise: v.value_paise });
    }
    const categoryRows = state.category_values.filter(
      (v) => memberIds.has(v.member_id) && (!args.p_to || v.value_date <= String(args.p_to)) && this.canSee(state, uid, 'category_values', v as unknown as Row),
    );
    return carryForward(categoryRows, holdingRows, { from: args.p_from as string | null, to: args.p_to as string | null }).map((r) => ({
      ...r,
      category: r.category as CategoryKey,
    }));
  }

  /** The caller's own active, not deleted member row in a family, else null. */
  private ownMember(state: FakeState, uid: string, memberId: unknown): MemberRow | null {
    const m = state.family_members.find((x) => x.id === memberId);
    return m && m.user_id === uid && m.status === 'active' && !m.deleted_at ? m : null;
  }

  /**
   * Inserts and deletes on holdings: RLS (your own member only), the column checks and the unique
   * key of supabase/DB_Setup.sql, in short. Deleting a holding removes its values, as the foreign
   * key does.
   */
  private holdingsWrite(state: FakeState, uid: string, op: QueryOp, payload: Row | Row[] | null, filters: Filter[]): Row[] {
    const deny = (code: string, message: string): never => {
      throw new Rejected(pgError(code, message));
    };
    state.holdings ??= [];
    if (op === 'delete') {
      const gone = state.holdings.filter((h) => this.ownMember(state, uid, h.member_id) && filters.every((f) => f(h as unknown as Row)));
      const ids = new Set(gone.map((h) => h.id));
      state.holdings = state.holdings.filter((h) => !ids.has(h.id));
      state.holding_values = (state.holding_values ?? []).filter((v) => !ids.has(v.holding_id));
      return gone as unknown as Row[];
    }
    const out: Row[] = [];
    for (const p of Array.isArray(payload) ? payload : [payload as Row]) {
      if (!this.ownMember(state, uid, p.member_id)) deny('42501', 'new row violates row-level security policy');
      if (!(CATEGORIES as readonly string[]).includes(String(p.category))) deny('23514', 'check');
      if (typeof p.kind !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(p.kind)) deny('23514', 'check');
      const label = typeof p.label === 'string' ? p.label.trim() : '';
      if (label.length < 1 || label.length > 200) deny('23514', 'check');
      const ref = p.ref ?? null;
      if (ref !== null && (typeof ref !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(ref))) deny('23514', 'check');
      const clash = state.holdings.find((h) => h.member_id === p.member_id && h.category === p.category && h.kind === p.kind && (h.ref ?? null) === ref);
      // An upsert on (member, category, kind, ref), as the refresh sink sends it, keeps the row.
      if (clash && op === 'upsert') {
        Object.assign(clash, { label: p.label as string, provider_login_id: (p.provider_login_id as string | null) ?? null });
        // Postgres sets every column the upsert sends, so a maturity date sent again replaces the old one.
        if ('maturity_date' in p) clash.maturity_date = (p.maturity_date as string | null) ?? null;
        out.push(clash as unknown as Row);
        continue;
      }
      if (clash) deny('23505', 'duplicate key value violates unique constraint');
      const row = {
        id: uuid(state),
        member_id: String(p.member_id),
        provider_login_id: (p.provider_login_id as string | null) ?? null,
        category: p.category as CategoryKey,
        kind: p.kind,
        label: p.label as string,
        ref,
        maturity_date: (p.maturity_date as string | null | undefined) ?? null,
        created_at: NOW,
      };
      state.holdings.push(row as HoldingRow);
      out.push(row as unknown as Row);
    }
    return out;
  }

  private saveHoldingValues(state: FakeState, uid: string, args: Record<string, unknown>): number {
    const member = this.ownMember(state, uid, args.p_member);
    if (!member) throw new Rejected(pgError('42501', 'You can only save your own values.'));
    const source = args.p_source ?? 'refresh';
    if (source !== 'manual' && source !== 'refresh' && source !== 'import') throw new Rejected(pgError('22023', 'This kind of save is not allowed.'));
    const items = args.p_values as Record<string, unknown>[];
    if (!Array.isArray(items) || items.length < 1 || items.length > 200) throw new Rejected(pgError('22023', 'Send 1 to 200 holdings in one save.'));
    state.holding_values ??= [];
    for (const item of items) {
      const holding = (state.holdings ?? []).find((h) => h.id === item.holding_id && h.member_id === member.id);
      if (!holding || typeof item.value_paise !== 'number' || !Number.isSafeInteger(item.value_paise)) {
        throw new Rejected(pgError('22023', 'The values could not be read.'));
      }
      const date = String(args.p_date);
      const usd = this.usdFields(holding, item, date);
      const existing = state.holding_values.find((v) => v.holding_id === holding.id && v.value_date === date);
      if (existing) Object.assign(existing, { value_paise: item.value_paise, ...usd, source, updated_at: NOW });
      else {
        state.holding_values.push({
          id: uuid(state),
          holding_id: holding.id,
          member_id: member.id,
          value_date: date,
          value_paise: item.value_paise,
          ...usd,
          source: source as HoldingValueRow['source'],
          created_at: NOW,
          updated_at: NOW,
        });
      }
      // Like the SQL: dollars typed for this day go into later copies of this day's or older dollars.
      if (usd.usd_cents !== null && usd.usd_typed_on === date) {
        for (const v of state.holding_values) {
          if (v.holding_id !== holding.id || v.member_id !== member.id || v.value_date <= date) continue;
          if (typeof v.usd_cents !== 'number' || typeof v.fx_rate_micros !== 'number' || !v.usd_typed_on || v.usd_typed_on > date) continue;
          v.usd_cents = usd.usd_cents;
          v.value_paise = Number((BigInt(usd.usd_cents) * BigInt(v.fx_rate_micros) + BigInt(500_000)) / BigInt(1_000_000));
          v.usd_typed_on = date;
          v.updated_at = NOW;
        }
      }
    }
    return items.length;
  }

  /**
   * The dollar fields of one save_holding_values item, checked the way the real function and
   * holding_values_usd_check do: all three or none, US stocks only, the rate's date on or before
   * the value's, and the rupees equal to cents times the rate, rounded half up.
   */
  private usdFields(holding: HoldingRow, item: Record<string, unknown>, date: string) {
    const given = ['usd_cents', 'fx_rate_micros', 'fx_rate_date', 'usd_typed_on'].filter((k) => item[k] !== undefined && item[k] !== null);
    if (given.length === 0) return { usd_cents: null, fx_rate_micros: null, fx_rate_date: null, usd_typed_on: null };
    const cents = item.usd_cents;
    const rate = item.fx_rate_micros;
    const rateDate = item.fx_rate_date;
    // Like the SQL: a rate or a rate date without whole cents is its own error.
    if (typeof cents !== 'number') throw new Rejected(pgError('22023', 'A rate needs a dollar value with it.'));
    if (
      !Number.isSafeInteger(cents) || cents < 0 || cents > 999_999_999_999_999 ||
      typeof rate !== 'number' || !Number.isSafeInteger(rate) || rate < 1 || rate > 999_999_999_999 ||
      typeof rateDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rateDate)
    ) {
      throw new Rejected(pgError('22023', "A dollar value needs whole cents, a rate and the rate's date."));
    }
    const real = new Date(`${rateDate}T00:00:00Z`);
    if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== rateDate) {
      throw new Rejected(pgError('22008', `date/time field value out of range: "${rateDate}"`));
    }
    if (rateDate > date) throw new Rejected(pgError('22023', "The rate's date cannot be after the value's date."));
    const paise = (BigInt(cents) * BigInt(rate) + BigInt(500_000)) / BigInt(1_000_000);
    if (BigInt(item.value_paise as number) !== paise) throw new Rejected(pgError('22023', 'The rupee amount does not match the dollars at that rate.'));
    let typedOn = date;
    if (item.usd_typed_on !== undefined && item.usd_typed_on !== null) {
      if (typeof item.usd_typed_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.usd_typed_on)) {
        throw new Rejected(pgError('22023', 'The day the dollars were typed must be a date.'));
      }
      const realTyped = new Date(`${item.usd_typed_on}T00:00:00Z`);
      if (Number.isNaN(realTyped.getTime()) || realTyped.toISOString().slice(0, 10) !== item.usd_typed_on) {
        throw new Rejected(pgError('22008', `date/time field value out of range: "${item.usd_typed_on}"`));
      }
      if (item.usd_typed_on > date) throw new Rejected(pgError('22023', "The day the dollars were typed cannot be after the value's date."));
      typedOn = item.usd_typed_on;
    }
    if (holding.category !== 'us_stocks') throw new Rejected(pgError('22023', 'Only US stocks can be saved in dollars.'));
    return { usd_cents: cents, fx_rate_micros: rate, fx_rate_date: rateDate, usd_typed_on: typedOn };
  }

  private claim(state: FakeState, uid: string, args: Record<string, unknown>): string {
    const placeholder = state.family_members.find((m) => m.id === args.p_placeholder && m.status === 'placeholder' && !m.deleted_at);
    if (!placeholder || !this.isAdmin(state, uid, placeholder.family_id)) {
      throw new Rejected(pgError('42501', 'Only an admin of this family can take over a placeholder.'));
    }
    const mine = this.activeRow(state, uid, placeholder.family_id) as MemberRow;
    if (
      state.category_values.some((v) => v.member_id === mine.id)
      || (state.holdings ?? []).some((h) => h.member_id === mine.id)
      || (state.provider_logins ?? []).some((l) => l.member_id === mine.id)
    ) {
      throw new Rejected(pgError('42501', 'You already have values or logins of your own.'));
    }
    Object.assign(placeholder, { user_id: uid, accepted_user_id: uid, status: 'active', level: mine.level, invited_email: mine.invited_email });
    Object.assign(mine, { user_id: null, accepted_user_id: null, status: 'placeholder', invited_email: null, level: 'member', deleted_at: NOW });
    this.checkCounts(state);
    return placeholder.id;
  }
}
