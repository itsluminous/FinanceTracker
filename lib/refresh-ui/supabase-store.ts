import {
  createRefreshRun,
  getRefreshRun,
  insertRefreshSteps,
  listRefreshRuns,
  listRefreshSteps,
  updateRefreshRun,
  updateRefreshStep,
  type DbRun,
  type DbStep,
} from '@/lib/db/refresh';
import type { Db } from '@/lib/db/types';
import {
  ERROR_CODES,
  validateRun,
  validateRunPatch,
  validateStep,
  validateStepPatch,
  type ErrorCode,
  type LoginPolicy,
  type RefreshRun,
  type RefreshStep,
  type RefreshStore,
  type RunPatch,
  type StepPatch,
  type TargetKind,
} from '@/lib/refresh';
import type { PolicyStore } from './local-policy-store';

export interface SupabaseRefreshStoreOptions {
  client: Db;
  /** Short device label stored with each run, for example "Android app". */
  device: string;
  /** Per-login caps: provider_logins columns, with a device cache (DbPolicyStore). */
  policies: PolicyStore;
  /**
   * The read targets of a login's provider, in order (its adapter's targets). refresh_steps has
   * no target column: a stored read step gets its target back from its place among its login's
   * read steps. A login whose stored read steps do not match its targets in number gets null
   * targets, and planRetry then reads every target of that login again.
   */
  targetsOf: (loginId: string) => readonly TargetKind[];
}

function toMs(iso: string): number;
function toMs(iso: string | null): number | null;
function toMs(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function toIso(ms: number | null | undefined): string | null {
  return ms == null ? null : new Date(ms).toISOString();
}

/** Postgres unique_violation, as Supabase reports it. */
function isDuplicateKey(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '23505';
}

/**
 * A code written by another app version that this one does not know reads as null: a failed login
 * step with no code blocks the next run (attempts.ts), so a newer version's blocking code stays one.
 */
function toErrorCode(code: string | null): ErrorCode | null {
  if (code === null) return null;
  return (ERROR_CODES as readonly string[]).includes(code) ? (code as ErrorCode) : null;
}

function fromDbRun(row: DbRun): RefreshRun {
  return {
    id: row.id,
    recordDate: row.recordDate,
    mode: row.mode,
    parentRunId: row.parentRunId,
    status: row.status,
    startedAt: toMs(row.startedAt) ?? 0,
    finishedAt: toMs(row.finishedAt),
  };
}

/**
 * Stored steps as the engine sees them: order and retry link come from the rows, each read step's
 * target from its place among its login's read steps (see targetsOf).
 */
export function fromDbSteps(rows: readonly DbStep[], targetsOf: (loginId: string) => readonly TargetKind[]): RefreshStep[] {
  const sorted = [...rows].sort((a, b) => a.stepOrder - b.stepOrder);
  const reads = new Map<string, DbStep[]>();
  for (const r of sorted) if (r.kind === 'read') reads.set(r.loginId, [...(reads.get(r.loginId) ?? []), r]);
  const target = new Map<string, TargetKind | null>();
  for (const [loginId, list] of reads) {
    const targets = targetsOf(loginId);
    list.forEach((r, i) => target.set(r.id, list.length === targets.length ? targets[i] : null));
  }
  return sorted.map((row) => ({
    id: row.id,
    runId: row.runId,
    order: row.stepOrder,
    loginId: row.loginId,
    target: row.kind === 'read' ? (target.get(row.id) ?? null) : null,
    kind: row.kind,
    status: row.status,
    errorCode: toErrorCode(row.errorCode),
    retryOf: row.retryOf,
    startedAt: toMs(row.startedAt),
    finishedAt: toMs(row.finishedAt),
  }));
}

/**
 * The engine's RefreshStore over lib/db/refresh.ts (refresh_runs and refresh_steps).
 * Every write is checked with the engine's closed-shape validators first, so
 * nothing but ids, codes, statuses and times can reach the tables.
 *
 * Step order and retryOf are stored (refresh_steps.step_order, retry_of), and
 * a step created already ended keeps its error code and finish time.
 */
export class SupabaseRefreshStore implements RefreshStore {
  /** createRun is retried by the engine; these keep a retry from inserting twice. */
  private readonly createdRuns = new Set<string>();
  private readonly createdSteps = new Set<string>();
  /** The target of each read step this store created, so this session never has to guess it. */
  private readonly targets = new Map<string, TargetKind | null>();

  constructor(private readonly o: SupabaseRefreshStoreOptions) {}

  async createRun(run: RefreshRun, steps: RefreshStep[]): Promise<void> {
    validateRun(run);
    steps.forEach((s) => validateStep(s));
    if (steps.some((s) => s.runId !== run.id)) throw new Error('step belongs to another run');
    for (const s of steps) this.targets.set(s.id, s.target);
    if (!this.createdRuns.has(run.id)) {
      try {
        await createRefreshRun(this.o.client, {
          id: run.id,
          recordDate: run.recordDate,
          mode: run.mode,
          parentRunId: run.parentRunId,
          device: this.o.device,
        });
      } catch (e) {
        // An earlier try committed but its response was lost: the row is ours, so carry on.
        if (!isDuplicateKey(e) || !(await getRefreshRun(this.o.client, run.id))) throw e;
      }
      this.createdRuns.add(run.id);
    }
    let missing = [...steps].sort((a, b) => a.order - b.order).filter((s) => !this.createdSteps.has(s.id));
    const insert = (list: RefreshStep[]) =>
      insertRefreshSteps(
        this.o.client,
        list.map((s) => ({
          id: s.id,
          runId: s.runId,
          stepOrder: s.order,
          retryOf: s.retryOf,
          loginId: s.loginId,
          kind: s.kind,
          status: s.status,
          // A step created already ended (a blocked login is stored skipped) keeps its reason.
          errorCode: s.errorCode,
          finishedAt: toIso(s.finishedAt),
        })),
      );
    if (missing.length) {
      try {
        await insert(missing);
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
        // Keep the steps this run already has; insert the rest. A clash with any other row still throws.
        const have = new Set((await listRefreshSteps(this.o.client, run.id)).map((r) => r.id));
        missing.filter((s) => have.has(s.id)).forEach((s) => this.createdSteps.add(s.id));
        missing = missing.filter((s) => !have.has(s.id));
        if (missing.length) await insert(missing);
      }
      missing.forEach((s) => this.createdSteps.add(s.id));
    }
  }

  async updateRun(runId: string, patch: RunPatch): Promise<void> {
    validateRunPatch(patch);
    const update: { status?: RunPatch['status']; finishedAt?: string | null } = {};
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.finishedAt !== undefined) update.finishedAt = toIso(patch.finishedAt);
    await updateRefreshRun(this.o.client, runId, update);
  }

  async updateStep(stepId: string, patch: StepPatch): Promise<void> {
    validateStepPatch(patch);
    const update: { status?: StepPatch['status']; errorCode?: string | null; startedAt?: string | null; finishedAt?: string | null } = {};
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.errorCode !== undefined) update.errorCode = patch.errorCode;
    if (patch.startedAt !== undefined) update.startedAt = toIso(patch.startedAt);
    if (patch.finishedAt !== undefined) update.finishedAt = toIso(patch.finishedAt);
    await updateRefreshStep(this.o.client, stepId, update);
  }

  async getRun(runId: string): Promise<RefreshRun | null> {
    const row = await getRefreshRun(this.o.client, runId);
    return row ? fromDbRun(row) : null;
  }

  async listSteps(runId: string): Promise<RefreshStep[]> {
    // Steps this store created keep the target they were made with; others are placed by order.
    return fromDbSteps(await listRefreshSteps(this.o.client, runId), this.o.targetsOf).map((s) =>
      this.targets.has(s.id) ? { ...s, target: this.targets.get(s.id) ?? null } : s,
    );
  }

  /** A day's runs, newest first, at most `limit` (the caller's own, by RLS). */
  async listRuns(recordDate: string, limit: number): Promise<RefreshRun[]> {
    const rows = await listRefreshRuns(this.o.client, recordDate, limit);
    return rows.map(fromDbRun);
  }

  async latestRun(recordDate: string): Promise<RefreshRun | null> {
    const [row] = await listRefreshRuns(this.o.client, recordDate, 1);
    return row ? fromDbRun(row) : null;
  }

  getLoginPolicy(loginId: string): Promise<LoginPolicy | null> {
    return this.o.policies.getLoginPolicy(loginId);
  }

  setLoginPolicy(policy: LoginPolicy): Promise<void> {
    return this.o.policies.setLoginPolicy(policy);
  }
}
