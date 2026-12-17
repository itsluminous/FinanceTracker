import type { LoginTarget, StepKind, TargetKind } from './types';
import type { RefreshRun, RefreshStep, RefreshStore } from './storage';

/** A step before it gets an id and run id. */
export interface PlannedStep {
  loginId: string;
  /** What a read step reads; null for a login step. */
  target: TargetKind | null;
  kind: StepKind;
  retryOf: string | null;
}

/** The targets a login's provider reads, in order (ProviderAdapter.targets). Unknown provider: none. */
export type TargetsOf = (provider: string) => readonly TargetKind[];

/**
 * Full refresh: per login a login step, then one read step per target its
 * provider reads (a bank: balances, then deposits). Steps of one login stay
 * together and in Settings order.
 */
export function planFull(logins: readonly LoginTarget[], targetsOf: TargetsOf): PlannedStep[] {
  const out: PlannedStep[] = [];
  for (const login of logins) {
    out.push({ loginId: login.id, target: null, kind: 'login', retryOf: null });
    for (const target of targetsOf(login.provider)) out.push({ loginId: login.id, target, kind: 'read', retryOf: null });
  }
  return out;
}

/**
 * Retry failed only: every step of the parent run that is not done (failed,
 * skipped, or left pending/running by a crash), plus the login step each one
 * needs, because the bank session from the parent run is gone. Steps whose
 * login or account is no longer in Settings are dropped. Order follows the
 * current Settings, so a retry runs in the same order as a full refresh.
 */
export function planRetry(parentSteps: readonly RefreshStep[], logins: readonly LoginTarget[], targetsOf: TargetsOf): PlannedStep[] {
  const notDone = parentSteps.filter((s) => s.status !== 'done');
  const byKey = new Map<string, RefreshStep>();
  for (const s of parentSteps) byKey.set(stepKey(s.loginId, s.target, s.kind), s);
  const wanted = new Set(notDone.map((s) => stepKey(s.loginId, s.target, s.kind)));

  const out: PlannedStep[] = [];
  for (const login of logins) {
    // A read step whose target is unknown (a stored row this version cannot place) retries every read.
    const unplaced = notDone.some((s) => s.loginId === login.id && s.kind === 'read' && s.target === null);
    const group = planFull([login], targetsOf).filter(
      (p) => p.kind !== 'login' && (unplaced || wanted.has(stepKey(p.loginId, p.target, p.kind))),
    );
    const loginKey = stepKey(login.id, null, 'login');
    const loginFailed = wanted.has(loginKey);
    if (group.length === 0 && !loginFailed) continue;
    out.push({ loginId: login.id, target: null, kind: 'login', retryOf: byKey.get(loginKey)?.id ?? null });
    for (const p of group) {
      out.push({ ...p, retryOf: byKey.get(stepKey(p.loginId, p.target, p.kind))?.id ?? null });
    }
  }
  return out;
}

function stepKey(loginId: string, target: TargetKind | null, kind: StepKind): string {
  return `${loginId}|${target ?? ''}|${kind}`;
}

export function materialize(runId: string, planned: readonly PlannedStep[], newId: () => string): RefreshStep[] {
  return planned.map((p, order) => ({
    id: newId(),
    runId,
    order,
    loginId: p.loginId,
    target: p.target,
    kind: p.kind,
    status: 'pending',
    errorCode: null,
    retryOf: p.retryOf,
    startedAt: null,
    finishedAt: null,
  }));
}

export interface RetryOffer {
  run: RefreshRun;
  /** Steps of that run that did not finish, in run order. */
  unfinished: RefreshStep[];
}

/** A run still marked running after this long was cut off (crash, closed app, store outage). */
export const STALE_RUN_MS = 60 * 60 * 1000;

/**
 * What the Refresh dialog needs on open: when today's latest run ended
 * partial or cancelled, or was cut off while running, offer "Retry failed
 * only" (default) or "Full refresh". Returns null when there is nothing to retry.
 */
export async function getRetryOffer(store: RefreshStore, recordDate: string, now: number): Promise<RetryOffer | null> {
  const run = await store.latestRun(recordDate);
  if (!run) return null;
  const stale = run.status === 'running' && now - run.startedAt >= STALE_RUN_MS;
  if (run.status !== 'partial' && run.status !== 'cancelled' && !stale) return null;
  const unfinished = (await store.listSteps(run.id)).filter((s) => s.status !== 'done');
  return unfinished.length ? { run, unfinished } : null;
}
