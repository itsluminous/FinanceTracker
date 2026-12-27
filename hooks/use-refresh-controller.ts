'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearLoginBlock,
  DEFAULT_ENGINE_OPTIONS,
  effectiveLoginMode,
  getRetryOffer,
  loginBlocks,
  RefreshEngine,
  STALE_RUN_MS,
  type LoginBlock,
  type LoginTarget,
  type RefreshRun,
  type RefreshStep,
  type StepView,
} from '@/lib/refresh';
import { recordDateOf, type RefreshDeps, type RunSecrets } from '@/lib/refresh-ui/deps';
import { noCredentials } from '@/lib/refresh-ui/vault-resolver';
import { useVaultOptional } from '@/components/vault/vault-provider';
import { UiPrompter } from '@/lib/refresh-ui/ui-prompter';
import { reduceRunView, type RunView } from '@/lib/refresh-ui/view-state';
import { browserNetwork, DiagnosticsRecorder } from '@/lib/diagnostics/recorder';
import { appRefreshLogStore } from '@/lib/diagnostics/store';

export type RefreshChoice = 'retry' | 'full';

export interface OfferInfo {
  runId: string;
  startedAt: number;
  unfinished: RefreshStep[];
}

export type ControllerState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'load_failed' }
  | { phase: 'web'; lastRun: RefreshRun | null; unfinished: RefreshStep[]; loadFailed?: boolean }
  | { phase: 'no_logins' }
  | { phase: 'ready'; offer: OfferInfo | null; locked: boolean }
  | { phase: 'running'; view: RunView | null }
  | { phase: 'finished'; view: RunView; storeFailed: boolean }
  | { phase: 'start_failed' };

export type RefreshBadge = 'idle' | 'running' | 'needs_you' | 'partial';

/** A login the next run will not log in to by itself; `cleared` once the user said they checked it. */
export interface BlockView extends LoginBlock {
  cleared: boolean;
}

export interface RefreshController {
  state: ControllerState;
  logins: LoginTarget[];
  badge: RefreshBadge;
  /** Logins the next run skips (shown with the retry choice and the summary). */
  blocks: BlockView[];
  /** "I checked, try this login again": clears one login's block. Resolves false when it could not be saved. */
  clearBlock(loginId: string): Promise<boolean>;
  /** Loads logins and the retry offer (or, on the web, the last run). */
  open(): Promise<void>;
  start(choice: RefreshChoice): Promise<void>;
  /** From the summary: retries what the run just shown did not finish. */
  retryFailed(): Promise<void>;
  stop(): void;
  answer(stepId: string, value: string): boolean;
  skip(stepId: string): boolean;
  /** Asks the bank for a new code on an OTP prompt that offers it (prompt.canResend). */
  resend(stepId: string): boolean;
  /** After a finished run, back to idle. Does nothing while a run is going. */
  reset(): void;
  /**
   * The vault locked during the current (or last shown) run: no login of it
   * is filled from then on. False for a run that needed no saved login.
   */
  vaultLocked: boolean;
}

/**
 * Owns at most one engine run. The run keeps going when the dialog closes
 * (the header badge shows it); it stops on stop() or unmount.
 *
 * Credentials: the vault resolver from getUnlockedVault() is passed straight
 * to the host for one run and never put in React state; only whether it has
 * locked is. A run whose logins are all user_types asks for no vault at all.
 */
function toStoredStep(st: StepView, runId: string): RefreshStep {
  return {
    id: st.id,
    runId,
    order: st.order,
    loginId: st.loginId,
    target: st.target,
    kind: st.kind,
    status: st.status,
    errorCode: st.errorCode,
    retryOf: st.retryOf,
    startedAt: st.startedAt,
    finishedAt: st.finishedAt,
  };
}

/** The engine's CAPTCHA cap for this app, used to count a step another device ran. */
const captchaMaxOf = (d: RefreshDeps) => d.engineOptions?.maxCaptchaAttempts ?? DEFAULT_ENGINE_OPTIONS.maxCaptchaAttempts;

export function useRefreshController(deps: RefreshDeps): RefreshController {
  const [state, setState] = useState<ControllerState>({ phase: 'idle' });
  const [logins, setLogins] = useState<LoginTarget[]>([]);
  const [knownPartial, setKnownPartial] = useState(false);
  const [blocks, setBlocks] = useState<BlockView[]>([]);
  const [vaultLocked, setVaultLocked] = useState(false);
  // While a run goes: reads whether its vault has locked. Holds no value.
  const lockProbeRef = useRef<(() => boolean) | null>(null);
  const prompter = useMemo(() => new UiPrompter(), []);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // Stop pressed while the vault is still unlocking, before there is a run to abort.
  const cancelStartRef = useRef(false);
  const mountedRef = useRef(true);
  // While a run is in progress: releases its keep-screen-on hold (idempotent).
  const screenHoldRef = useRef<(() => void) | null>(null);
  const loginsRef = useRef<LoginTarget[]>([]);
  // Each open() takes a number; reset() and a newer open() make older results stale.
  const loadSeqRef = useRef(0);
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const safeSet = useCallback((s: ControllerState) => {
    if (mountedRef.current) setState(s);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      // A run nobody can see must not keep the screen on while it winds down.
      screenHoldRef.current?.();
      screenHoldRef.current = null;
      // The provider login session of the last run ends with the screen that showed it.
      depsRef.current.platform?.endSession?.().catch(() => undefined);
    };
  }, []);

  const checkLock = useCallback(() => {
    if (lockProbeRef.current?.() && mountedRef.current) setVaultLocked(true);
  }, []);

  // A lock through the app's vault (the user, auto-lock, sign-out) re-renders here; a fill would fail anyway.
  const vaultStatus = useVaultOptional()?.status;
  useEffect(() => {
    checkLock();
  }, [vaultStatus, checkLock]);

  // For the header badge only: a failed read leaves the badge idle.
  useEffect(() => {
    let live = true;
    const d = depsRef.current;
    getRetryOffer(d.store, recordDateOf(d.clock), d.clock.now()).then(
      (offer) => live && setKnownPartial(offer !== null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  const open = useCallback(async () => {
    if (runningRef.current) return;
    const d = depsRef.current;
    const seq = ++loadSeqRef.current;
    const live = () => seq === loadSeqRef.current && mountedRef.current;
    safeSet({ phase: 'loading' });
    if (mountedRef.current) setBlocks([]);
    const today = recordDateOf(d.clock);
    try {
      const list = await d.loadLogins();
      if (!live()) return;
      loginsRef.current = list;
      setLogins(list);
      if (!d.platform) {
        const lastRun = await d.store.latestRun(today);
        // A run still going on the phone has not failed anything yet; one left 'running' past
        // STALE_RUN_MS was abandoned (the engine's own rule), so its steps did not finish.
        const going = lastRun?.status === 'running' && d.clock.now() - lastRun.startedAt < STALE_RUN_MS;
        const unfinished = lastRun && !going ? (await d.store.listSteps(lastRun.id)).filter((s) => s.status !== 'done') : [];
        if (live()) safeSet({ phase: 'web', lastRun, unfinished });
        return;
      }
      if (list.length === 0) {
        safeSet({ phase: 'no_logins' });
        return;
      }
      const offer = await getRetryOffer(d.store, today, d.clock.now());
      const blocked = await loginBlocks(d.store, d.platform.adapters, list, today, captchaMaxOf(d));
      if (!live()) return;
      setKnownPartial(offer !== null);
      setBlocks(blocked.map((b) => ({ ...b, cleared: false })));
      safeSet({
        phase: 'ready',
        locked: false,
        offer: offer ? { runId: offer.run.id, startedAt: offer.run.startedAt, unfinished: offer.unfinished } : null,
      });
    } catch {
      if (!live()) return;
      // On the web, manual entry needs none of these reads: keep the panel.
      safeSet(d.platform ? { phase: 'load_failed' } : { phase: 'web', lastRun: null, unfinished: [], loadFailed: true });
    }
  }, [safeSet]);

  const run = useCallback(
    async (parentRunId: string | null, offerForLocked: OfferInfo | null) => {
      const d = depsRef.current;
      const platform = d.platform;
      if (!platform || runningRef.current) return;
      runningRef.current = true;
      cancelStartRef.current = false;
      // The screen stays on from the start (the vault prompt included) until the run ends, however it ends.
      let releaseScreen: (() => void) | null = null;
      try {
        releaseScreen = platform.holdScreenOn?.() ?? null;
      } catch {
        releaseScreen = null;
      }
      screenHoldRef.current = releaseScreen;
      if (mountedRef.current) setVaultLocked(false);
      // Show that the run is starting (and offer Stop) while the vault unlocks.
      safeSet({ phase: 'running', view: null });
      try {
        // Only a login the app fills needs the vault. That is the mode the engine will use: the
        // saved mode, lowered by the provider's reader and by a cap set after a security prompt,
        // so a run whose logins all come out at user_types needs none. A cap the store could not
        // read (a read that fails, or the closed view with no security prompt on record that the
        // policy store returns for one) counts as none here, so the vault is asked for: the
        // engine reads the cap again and still applies the real one, and the vault resolver
        // refuses a login capped at typing in the database. Unlocking decrypts nothing by itself.
        const inRun = parentRunId && offerForLocked ? new Set(offerForLocked.unfinished.map((st) => st.loginId)) : null;
        const fills = async (l: LoginTarget): Promise<boolean> => {
          if (l.loginMode === 'user_types' || (inRun && !inRun.has(l.id))) return false;
          const adapter = platform.adapters.find((a) => a.provider === l.provider);
          if (!adapter) return false;
          const read = await d.store.getLoginPolicy(l.id).catch(() => null);
          const vouched = read && read.modeCap !== null && read.lastSecurityPromptAt == null ? null : read;
          return effectiveLoginMode(l.loginMode, adapter.maxLoginMode, vouched) !== 'user_types';
        };
        const needsVault = (await Promise.all(loginsRef.current.map(fills))).some(Boolean);
        // Stop, or the screen going away, while the caps were read: no vault prompt.
        if (!mountedRef.current) return;
        if (cancelStartRef.current) {
          safeSet({ phase: 'ready', offer: offerForLocked, locked: false });
          return;
        }
        let vault: RunSecrets | null;
        try {
          vault = needsVault ? await d.getUnlockedVault() : noCredentials;
        } catch {
          vault = null;
        }
        if (!mountedRef.current) {
          // Unmounted while the vault was being unlocked: never start a run nobody can see or stop.
          vault = null;
          return;
        }
        if (cancelStartRef.current) {
          vault = null;
          safeSet({ phase: 'ready', offer: offerForLocked, locked: false });
          return;
        }
        if (!vault) {
          safeSet({ phase: 'ready', offer: offerForLocked, locked: true });
          return;
        }
        const ac = new AbortController();
        abortRef.current = ac;
        const probe = vault.isLocked?.bind(vault);
        lockProbeRef.current = probe ? () => probe() : null;
        let view: RunView | null = null;
        // The run's log for Settings > Refresh logs, kept on this device only if the run does not finish.
        const logs = d.refreshLogs === undefined ? appRefreshLogStore() : d.refreshLogs;
        const recorder = logs
          ? new DiagnosticsRecorder({
              store: logs,
              logins: loginsRef.current.map((l) => ({ id: l.id, provider: l.provider, loginMode: l.loginMode })),
              env: { platform: platform.device === 'Android app' ? 'Android app' : 'Web app' },
              network: browserNetwork,
            })
          : null;
        const engine = new RefreshEngine(
          {
            host: platform.createHost(vault),
            adapters: platform.adapters,
            store: d.store,
            sink: d.sink,
            prompter,
            clock: d.clock,
            newId: d.newId,
          },
          d.engineOptions,
        );
        vault = null;
        // Attached once the engine exists, inside the try whose finally detaches them.
        let stopNative: (() => void) | null = null;
        try {
          if (recorder && platform.diagnostics) {
            try {
              stopNative = platform.diagnostics.listen((e) => recorder.onNative(e));
              platform.diagnostics.env().then(
                (env) => recorder.setEnv(env),
                () => undefined,
              );
            } catch {
              // The log goes without the provider page's native events; the refresh is unaffected.
            }
          }
          await engine.run({
            recordDate: recordDateOf(d.clock),
            mode: parentRunId ? 'retry_failed' : 'full',
            ...(parentRunId ? { parentRunId } : {}),
            logins: loginsRef.current,
            signal: ac.signal,
            onEvent: (e) => {
              recorder?.onEvent(e);
              view = reduceRunView(view, e);
              checkLock();
              safeSet({ phase: 'running', view });
            },
          });
          const done: RunView = view!;
          if (mountedRef.current) {
            setKnownPartial(done.summary?.status === 'partial' || done.summary?.status === 'cancelled');
            setBlocks((done.summary?.blockedLogins ?? []).map((b) => ({ ...b, cleared: false })));
          }
          safeSet({ phase: 'finished', view: done, storeFailed: false });
        } catch {
          const v: RunView | null = view;
          if (v && (v as RunView).summary) {
            if (mountedRef.current) {
              setKnownPartial(true);
              setBlocks(((v as RunView).summary?.blockedLogins ?? []).map((b) => ({ ...b, cleared: false })));
            }
            safeSet({ phase: 'finished', view: v, storeFailed: true });
          } else {
            safeSet({ phase: 'start_failed' });
          }
        } finally {
          try {
            stopNative?.();
          } catch {
            // Nothing more to detach.
          }
          recorder?.dispose();
          checkLock();
          lockProbeRef.current = null;
          abortRef.current = null;
        }
      } finally {
        runningRef.current = false;
        releaseScreen?.();
        if (screenHoldRef.current === releaseScreen) screenHoldRef.current = null;
      }
    },
    [prompter, safeSet, checkLock],
  );

  const start = useCallback(
    async (choice: RefreshChoice) => {
      const offer = state.phase === 'ready' ? state.offer : null;
      await run(choice === 'retry' && offer ? offer.runId : null, offer);
    },
    [run, state],
  );

  const retryFailed = useCallback(async () => {
    if (state.phase !== 'finished' || !state.view.summary) return;
    const s = state.view.summary;
    if (s.retryableStepIds.length === 0) return;
    // From the summary in hand, not the store: after a failed save the store may be behind.
    const retryable = new Set(s.retryableStepIds);
    const unfinished = s.steps.filter((st) => retryable.has(st.id)).map((st) => toStoredStep(st, s.runId));
    await run(s.runId, { runId: s.runId, startedAt: s.startedAt, unfinished });
  }, [run, state]);

  const stop = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    else if (runningRef.current) cancelStartRef.current = true;
  }, []);
  const answer = useCallback((stepId: string, value: string) => prompter.answer(stepId, value), [prompter]);
  const skip = useCallback((stepId: string) => prompter.skip(stepId), [prompter]);
  const resend = useCallback((stepId: string) => prompter.resend(stepId), [prompter]);
  const reset = useCallback(() => {
    if (runningRef.current) return;
    // A finished run's provider page stays open (to finish by hand after a security stop) until the dialog closes.
    depsRef.current.platform?.endSession?.().catch(() => undefined);
    loadSeqRef.current++;
    if (mountedRef.current) {
      setBlocks([]);
      setVaultLocked(false);
    }
    safeSet({ phase: 'idle' });
  }, [safeSet]);

  const clearBlock = useCallback(
    async (loginId: string) => {
      if (runningRef.current) return false;
      const d = depsRef.current;
      try {
        await clearLoginBlock(d.store, loginId, recordDateOf(d.clock), d.clock.now());
      } catch {
        return false;
      }
      if (mountedRef.current) setBlocks((bs) => bs.map((b) => (b.loginId === loginId ? { ...b, cleared: true } : b)));
      return true;
    },
    [],
  );

  const badge: RefreshBadge =
    state.phase === 'running'
      ? state.view?.prompt
        ? 'needs_you'
        : 'running'
      : knownPartial
        ? 'partial'
        : 'idle';

  return { state, logins, badge, blocks, clearBlock, open, start, retryFailed, stop, answer, skip, resend, reset, vaultLocked };
}
