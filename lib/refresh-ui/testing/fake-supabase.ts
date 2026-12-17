/**
 * Test-only: an in-memory stand-in for the parts of the Supabase client that lib/db/refresh.ts
 * uses (refresh_runs, refresh_steps, provider_logins, family_members, holdings, and the
 * save_holding_values RPC). Ported from BankrollTracker's fake and generalised to PF's tables.
 * It never touches the network. Rows are stored as the database would return them (snake_case,
 * ISO times). The RPC applies the schema's own-member rule: it refuses a member that is not the
 * signed-in user's (`userId`), as is_own_member does.
 */
import type { Db } from '@/lib/db/types';

type Row = Record<string, unknown>;
type Result = { data: unknown; error: unknown };

export interface FakeSupabase {
  client: Db;
  tables: Record<string, Row[]>;
  /** Every write, for leak checks. */
  writes: Array<{ table: string; op: 'insert' | 'update' | 'upsert' | 'rpc'; payload: unknown }>;
  /** Makes the next N operations on a table fail. */
  failNext(table: string, times?: number): void;
  /** The next write to the table commits but its response is lost (the caller sees an error). */
  loseNextResponse(table: string): void;
  /** Every later update to the table fails with this error (a database rule refusing it). */
  refuseUpdates(table: string, error: { code: string; message: string }): void;
  /** Stop refusing updates on a table. */
  allowUpdates(table: string): void;
}

let seq = 0;
const uuid = () => {
  seq++;
  return `00000000-0000-4000-8000-${seq.toString(16).padStart(12, '0')}`;
};

export const FAKE_USER_ID = 'aaaaaaaa-0000-4000-8000-0000000000aa';
export const FAKE_MEMBER_ID = 'dddddddd-0000-4000-8000-0000000000dd';

export function fakeSupabase(now: () => number = () => Date.UTC(2026, 11, 5, 4, 0, 0), userId = FAKE_USER_ID): FakeSupabase {
  const tables: Record<string, Row[]> = {
    refresh_runs: [],
    refresh_steps: [],
    provider_logins: [],
    family_members: [{ id: FAKE_MEMBER_ID, user_id: userId, status: 'active', deleted_at: null }],
    holdings: [],
    holding_values: [],
  };
  const writes: FakeSupabase['writes'] = [];
  const failures = new Map<string, number>();
  const lost = new Set<string>();
  const refused = new Map<string, { code: string; message: string }>();

  const failing = (table: string): Result | null => {
    const left = failures.get(table) ?? 0;
    if (left <= 0) return null;
    failures.set(table, left - 1);
    return { data: null, error: new Error(`fake ${table} failure`) };
  };

  const defaults = (table: string, row: Row): Row => {
    const out: Row = { ...row };
    out.id ??= uuid();
    if (table === 'refresh_runs') {
      out.status ??= 'running';
      out.started_at ??= new Date(now()).toISOString();
      out.finished_at ??= null;
    }
    if (table === 'refresh_steps') {
      out.status ??= 'pending';
      out.error_code ??= null;
      out.started_at ??= null;
      out.finished_at ??= null;
    }
    return out;
  };

  function builder(table: string) {
    let op: 'select' | 'insert' | 'update' | 'upsert' = 'select';
    let payload: unknown = null;
    let conflict: string[] = [];
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<{ col: string; asc: boolean }> = [];
    let limit: number | null = null;
    let offset = 0;
    let single: 'single' | 'maybe' | null = null;

    const run = (): Result => {
      const failed = failing(table);
      if (failed) return failed;
      const rows = (tables[table] ??= []);
      if (op === 'update' && refused.has(table)) return { data: null, error: refused.get(table) };
      let out: Row[];
      if (op === 'insert' || op === 'upsert') {
        const items = (Array.isArray(payload) ? payload : [payload]) as Row[];
        out = [];
        for (const it of items) {
          const match = op === 'upsert' && conflict.length ? rows.find((r) => conflict.every((c) => r[c] === it[c])) : undefined;
          if (match) {
            Object.assign(match, it, { id: match.id });
            out.push(match);
            continue;
          }
          if (it.id !== undefined && rows.some((r) => r.id === it.id)) {
            return { data: null, error: Object.assign(new Error('duplicate key'), { code: '23505' }) };
          }
          const row = defaults(table, it);
          rows.push(row);
          out.push(row);
        }
        writes.push({ table, op, payload });
        if (lost.delete(table)) return { data: null, error: new Error(`fake ${table} response lost`) };
      } else {
        out = rows.filter((r) => filters.every((f) => f(r)));
        if (op === 'update') {
          out.forEach((r) => Object.assign(r, payload as Row));
          writes.push({ table, op, payload });
        }
      }
      if (orders.length) {
        const key = (v: unknown) => (typeof v === 'number' ? v : String(v));
        out = [...out].sort((a, b) => {
          for (const { col, asc } of orders) {
            const c = key(a[col]) < key(b[col]) ? -1 : key(a[col]) > key(b[col]) ? 1 : 0;
            if (c !== 0) return c * (asc ? 1 : -1);
          }
          return 0;
        });
      }
      if (limit !== null) out = out.slice(offset, offset + limit);
      else if (offset > 0) out = out.slice(offset);
      const copy = out.map((r) => ({ ...r }));
      if (single === 'single') {
        return copy.length === 1 ? { data: copy[0], error: null } : { data: null, error: new Error('not exactly one row') };
      }
      if (single === 'maybe') return { data: copy[0] ?? null, error: null };
      return { data: copy, error: null };
    };

    const b = {
      select: () => b,
      insert: (p: unknown) => ((op = 'insert'), (payload = p), b),
      update: (p: unknown) => ((op = 'update'), (payload = p), b),
      upsert: (p: unknown, o?: { onConflict?: string }) => ((op = 'upsert'), (payload = p), (conflict = (o?.onConflict ?? '').split(',').filter(Boolean)), b),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
      in: (c: string, vs: readonly unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      gte: (c: string, v: unknown) => (filters.push((r) => String(r[c]) >= String(v)), b),
      order: (col: string, o?: { ascending?: boolean }) => (orders.push({ col, asc: o?.ascending !== false }), b),
      limit: (n: number) => ((limit = n), b),
      range: (from: number, to: number) => ((offset = from), (limit = to - from + 1), b),
      single: () => ((single = 'single'), b),
      maybeSingle: () => ((single = 'maybe'), b),
      then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    };
    return b;
  }

  const rpc = async (name: string, args: Record<string, unknown>): Promise<Result> => {
    if (name !== 'save_holding_values') return { data: null, error: new Error('rpc not faked') };
    const failed = failing('holding_values');
    if (failed) return failed;
    const own = tables.family_members.find((m) => m.user_id === userId && m.status === 'active' && m.deleted_at === null);
    if (!own || own.id !== args.p_member) return { data: null, error: { code: '42501', message: 'not your member' } };
    const values = (args.p_values ?? []) as Row[];
    for (const v of values) {
      const h = tables.holdings.find((x) => x.id === v.holding_id);
      if (!h || h.member_id !== own.id) return { data: null, error: { code: '42501', message: 'not your holding' } };
    }
    for (const v of values) {
      const i = tables.holding_values.findIndex((x) => x.holding_id === v.holding_id && x.record_date === args.p_date);
      const row = { ...v, record_date: args.p_date, source: args.p_source };
      if (i >= 0) tables.holding_values[i] = row;
      else tables.holding_values.push(row);
    }
    writes.push({ table: 'holding_values', op: 'rpc', payload: args });
    return { data: values.length, error: null };
  };

  const client = { from: (table: string) => builder(table), rpc };
  return {
    client: client as unknown as Db,
    tables,
    writes,
    failNext(table, times = 1) {
      failures.set(table, times);
    },
    loseNextResponse(table) {
      lost.add(table);
    },
    refuseUpdates(table, error) {
      refused.set(table, error);
    },
    allowUpdates(table) {
      refused.delete(table);
    },
  };
}
