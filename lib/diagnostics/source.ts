/**
 * Where the Refresh logs page gets its runs.
 * - In the Android app: the detailed logs this phone kept (store.ts).
 * - On the web: the step list of each unfinished run from the database (refresh_runs and
 *   refresh_steps), built into the same LogRecord shape with no trace (stepsOnly).
 * Both list runs of the last 10 days that did not finish: failed, partly done, stopped or left running.
 */
import { listRefreshLogins, listRefreshSteps, listUnfinishedRefreshRuns, type DbRun, type DbStep, type RefreshLoginRow } from '@/lib/db/refresh';
import type { Db } from '@/lib/db/types';
import { refreshAdapters } from '@/lib/refresh/adapters';
import { fromDbSteps } from '@/lib/refresh-ui/supabase-store';
import { STALE_RUN_MS } from '@/lib/refresh/plan';
import { isRecording } from './recorder';
import { LOG_FORMAT, sanitizeRecord, type LogRecord } from './record';
import { MAX_LOG_DAYS, MAX_LOG_RUNS, type RefreshLogStore } from './store';

export interface RefreshLogSource {
  /** Detailed (phone) or steps only (web). */
  kind: 'device' | 'database';
  /** Unfinished runs of the last 10 days, newest first. */
  list(): Promise<LogRecord[]>;
}

/** The phone's own logs; a run still being recorded in this app is left out until it ends. */
export function deviceLogSource(store: RefreshLogStore): RefreshLogSource {
  return {
    kind: 'device',
    list: async () => store.list().filter((r) => r.run.status !== 'done' && !isRecording(r.run.id)),
  };
}

const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/**
 * A database run as a steps-only LogRecord. Logins are numbered in step order, as on the phone;
 * only each login's provider and mode are read from Settings, and each read step's target from its
 * place among its login's read steps (fromDbSteps).
 */
export function stepsRecord(run: DbRun, steps: readonly DbStep[], logins: readonly RefreshLoginRow[]): LogRecord | null {
  const loginById = new Map(logins.map((l) => [l.id, l]));
  const targetsOf = (loginId: string) => refreshAdapters().find((a) => a.provider === loginById.get(loginId)?.provider)?.targets ?? [];
  const placed = fromDbSteps(steps, targetsOf);
  const loginNo = new Map<string, number>();
  for (const s of placed) if (!loginNo.has(s.loginId)) loginNo.set(s.loginId, loginNo.size + 1);
  const raw = {
    v: LOG_FORMAT,
    run: {
      id: run.id,
      recordDate: run.recordDate,
      mode: run.mode,
      parentRunId: run.parentRunId,
      status: run.status,
      startedAt: ms(run.startedAt),
      finishedAt: ms(run.finishedAt),
    },
    env: { platform: 'Web app' },
    logins: [...loginNo.keys()].map((id) => ({ provider: loginById.get(id)?.provider ?? null, modeUsed: null, modeSet: loginById.get(id)?.loginMode ?? null })),
    steps: placed.map((s) => ({
      order: s.order,
      kind: s.kind,
      status: s.status,
      errorCode: s.errorCode,
      login: loginNo.get(s.loginId),
      target: s.target,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
    })),
    entries: [],
    dropped: 0,
    stepsOnly: true,
  };
  // Through the same check as a stored record, so the web log holds only what the allowlist names.
  return sanitizeRecord(raw);
}

/** yyyy-MM-dd of the first day kept (today and the 9 days before it). */
export function firstKeptDate(now: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() - (MAX_LOG_DAYS - 1));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function databaseLogSource(client: Db, userId: string, now: () => number = Date.now): RefreshLogSource {
  return {
    kind: 'database',
    async list() {
      const at = now();
      // A run still "running" within the engine's stale limit may be going on the phone right now:
      // it is not listed until it ends or goes stale (STALE_RUN_MS, the rule the app uses elsewhere).
      const runs = (await listUnfinishedRefreshRuns(client, firstKeptDate(at), MAX_LOG_RUNS)).filter((r) => {
        if (r.status !== 'running') return true;
        const started = ms(r.startedAt);
        return started !== null && at - started >= STALE_RUN_MS;
      });
      if (runs.length === 0) return [];
      const [logins, steps] = await Promise.all([listRefreshLogins(client, userId), Promise.all(runs.map((r) => listRefreshSteps(client, r.id)))]);
      return runs.map((r, i) => stepsRecord(r, steps[i], logins)).filter((r): r is LogRecord => r !== null);
    },
  };
}
