import type { Db } from '@/lib/db/types';

export interface RecordedQuery {
  table: string;
  op: 'select' | 'insert' | 'update' | 'upsert';
  /** upsert options (onConflict), when there were any. */
  options?: unknown;
  payload: unknown;
  columns: string | null;
  filters: [string, ...unknown[]][];
}

export interface RecordedRpc {
  name: string;
  args: Record<string, unknown>;
  /** order and range calls on the RPC, when there were any. */
  filters?: unknown[][];
}

type Reply = { data: unknown; error: unknown };

/**
 * A stand-in client that records every query and RPC and answers from a
 * queue, in call order. Tests assert on the recorded calls: which table,
 * which filters, which RPC arguments.
 */
export function recordingDb(replies: Reply[] = [], user: { id: string; email: string } | null = null) {
  const queries: RecordedQuery[] = [];
  const rpcs: RecordedRpc[] = [];
  const queue = [...replies];
  const next = (): Reply => queue.shift() ?? { data: [], error: null };

  const builder = (query: RecordedQuery) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['eq', 'neq', 'is', 'in', 'gte', 'lte', 'order', 'limit', 'range', 'lt']) {
      chain[method] = (...args: unknown[]) => {
        query.filters.push([method, ...args]);
        return chain;
      };
    }
    chain.select = (columns: string) => {
      query.columns = columns;
      return chain;
    };
    chain.maybeSingle = () => {
      query.filters.push(['maybeSingle']);
      return chain;
    };
    chain.then = (resolve: (r: Reply) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(next()).then(resolve, reject);
    return chain;
  };

  const db = {
    from(table: string) {
      return {
        select(columns: string) {
          const q: RecordedQuery = { table, op: 'select', payload: null, columns, filters: [] };
          queries.push(q);
          return builder(q);
        },
        insert(payload: unknown) {
          const q: RecordedQuery = { table, op: 'insert', payload, columns: null, filters: [] };
          queries.push(q);
          return builder(q);
        },
        update(payload: unknown) {
          const q: RecordedQuery = { table, op: 'update', payload, columns: null, filters: [] };
          queries.push(q);
          return builder(q);
        },
        upsert(payload: unknown, options?: unknown) {
          const q: RecordedQuery = { table, op: 'upsert', payload, options, columns: null, filters: [] };
          queries.push(q);
          return builder(q);
        },
      };
    },
    rpc(name: string, args: Record<string, unknown>) {
      const call: RecordedRpc = { name, args };
      rpcs.push(call);
      // Like supabase-js, an RPC call can be ordered and ranged before it is awaited.
      const chain: Record<string, unknown> = {};
      for (const method of ['order', 'range']) {
        chain[method] = (...a: unknown[]) => {
          (call.filters ??= []).push([method, ...a]);
          return chain;
        };
      }
      chain.then = (resolve: (r: Reply) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(next()).then(resolve, reject);
      return chain;
    },
    auth: {
      getUser: async () =>
        user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'Auth session missing!' } },
    },
  };

  return { db: db as unknown as Db, queries, rpcs };
}

/** A family_members row as getMyMembership reads it. */
export function membershipRow(fields: { id: string; userId: string; familyId?: string; name?: string }) {
  return {
    id: fields.id,
    family_id: fields.familyId ?? 'family-1',
    display_name: 'Test person',
    level: 'member',
    status: 'active',
    user_id: fields.userId,
    deleted_at: null,
    families: { name: fields.name ?? 'Test family' },
  };
}
