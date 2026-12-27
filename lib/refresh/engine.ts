import type { Action, DetailRow, Goal, ListPosition, LoginForm, ParsedPage, ProviderAdapter, CodeForm } from './adapter';
import { abortError, isAbortError, systemClock, type Clock } from './clock';
import type { LoginHelp, NeedsUserKind, RefreshEvent, RefreshEventListener, RunSummary, StepView, TargetResult } from './events';
import { isActionable, isTargetActionable } from './dom';
import { KeypadInterruptedError, ProviderMaintenanceError, NotOnScreenError, PageChangedError, PageDialogError, PageLockError, TargetRefusedError, type ActGuard, type RefreshHost, type WaitCondition } from './host';
import { pagePath } from './page-path';
import { capAfterSecurityPrompt, effectiveLoginMode, COOL_OFF_MS } from './policy';
import {
  attemptLimitOf,
  attemptState,
  basePolicy,
  blocksNextRun,
  copyLedger,
  failedLoginBlock,
  isRefusal,
  loginStepHistory,
  type AttemptState,
  type BlockCause,
  type LoginBlock,
} from './attempts';
import { materialize, planFull, planRetry } from './plan';
import { SaveError, type PromptRequest, type ResultSink, type UserPrompter } from './prompter';
import { secretRef, SecretUnavailableError, type SecretField, type SecretRef } from './secrets';
import { MAX_LEDGER_STEPS, MAX_REFUSED_SUBMITS, type RefreshRun, type RefreshStep, type RefreshStore } from './storage';
import { HOLDING_KINDS, TARGET_HOLDING_KINDS } from './types';
import type {
  Classification,
  ErrorCode,
  HoldingRead,
  LoginMode,
  LoginTarget,
  PageNotice,
  PageSnapshot,
  RunMode,
  RunStatus,
  StepStatus,
  TargetKind,
  View,
  WindowInfo,
} from './types';

export interface EngineDeps {
  host: RefreshHost;
  adapters: readonly ProviderAdapter[];
  store: RefreshStore;
  sink: ResultSink;
  prompter: UserPrompter;
  clock?: Clock;
  newId?: () => string;
  /** Inert HTML parsing; defaults to DOMParser, which runs no script and loads nothing. */
  parseHtml?: (html: string) => Document;
}

export interface EngineOptions {
  /** How long the user has for a login, OTP or CAPTCHA (5 minutes). */
  userWaitMs: number;
  /** How often the engine re-reads the page while waiting. */
  pollMs: number;
  /** How long to wait for a page to finish loading after an action. */
  settleMs: number;
  /** Pause between banks, as run.py did. */
  betweenLoginsMs: number;
  /** CAPTCHA tries within one window. */
  maxCaptchaAttempts: number;
  /** Navigation rounds before a step gives up as layout_changed. */
  maxRoundsPerStep: number;
  coolOffMs: number;
  /** Attempts for one store write before the run stops. */
  storeAttempts: number;
  /** After the engine submits, how long a bank that checks by XHR gets to change the page. */
  submitResponseMs: number;
  /**
   * How long a page still loading (the host refuses to read it) may take before the step fails as
   * page_not_loaded. PNB's login page can take a minute or more (one of its scripts took 30 s to over 90 s).
   */
  pageLoadMs: number;
}

export const DEFAULT_ENGINE_OPTIONS: EngineOptions = {
  userWaitMs: 5 * 60 * 1000,
  pollMs: 1000,
  settleMs: 15_000,
  betweenLoginsMs: 5000,
  maxCaptchaAttempts: 3,
  maxRoundsPerStep: 25,
  coolOffMs: COOL_OFF_MS,
  storeAttempts: 3,
  submitResponseMs: 30_000,
  pageLoadMs: 180_000,
};

export interface RunInput {
  /** YYYY-MM-DD */
  recordDate: string;
  mode: RunMode;
  logins: readonly LoginTarget[];
  /** Required for retry_failed. */
  parentRunId?: string;
  signal?: AbortSignal;
  onEvent?: RefreshEventListener;
}

/** A step ending with an error code. Carries no page content or value. */
class StepFailure extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
    this.name = 'StepFailure';
  }
}

export { isActionable };

/** The store kept failing; the run cannot record what it does, so it stops. */
export class RefreshStoreError extends Error {
  constructor() {
    super('Refresh status could not be saved');
    this.name = 'RefreshStoreError';
  }
}

const fail = (code: ErrorCode): never => {
  throw new StepFailure(code);
};

/** What a read step saved, for the summary. Only counts and a total, never a holding. */
interface ReadResult {
  count: number;
  totalPaise: number;
}

/** Per-step state for OTP / CAPTCHA handling. Dropped when the step ends. */
interface CodeState {
  deadline: number | null;
  /** Submissions seen so far: by the app, or by the user on the bank page. */
  attempts: number;
  lastValue: string | null;
  /** OTP only: new codes asked through the app in this step (CodeForm.resend), at most MAX_CODE_RESENDS. */
  resends: number;
}

interface StepCtx {
  run: RunState;
  step: RefreshStep;
  login: LoginTarget;
  adapter: ProviderAdapter;
  mode: LoginMode;
  /** Credential fields filled in this step; a login over several pages fills each once. */
  credentialsFilled: Set<SecretField>;
  /** One deadline per step for a login typed on the bank page. */
  loginDeadline: number | null;
  /** How long snapshotLoaded waits for a page still loading (opts.pageLoadMs; 0 in a logout: no wait). */
  pageLoadMs: number;
  /**
   * Set once a page of this step stayed loading for pageLoadMs (snapshotLoaded failed it): a later
   * read of that page still loading fails at once, so a caller that takes the failure for "the page
   * moved on" and reads again does not start the wait over. Cleared by the next successful read.
   */
  pageLoadTimedOut: boolean;
  otp: CodeState;
  captcha: CodeState;
  /** Set once the bank accepted the password in this step (attempts.ts). */
  accepted: boolean;
  /** Set once this step counted a password submit (filled by the app or submitted by the user on the page). */
  passwordCounted: boolean;
  /** Selectors the engine clicked, per document (loadId and navSeq). */
  tapped: Map<string, Set<string>>;
  /** Login-form submits the engine tapped in this step (auto), for the adapter's maxLoginSubmits. */
  loginSubmits: number;
  /** Clicks in a row of one control on one document that left the page's view unchanged. */
  clickCount: Map<string, number>;
  /** The last click made, to tell a repeat from a click after the page moved on. */
  lastClicked: { key: string; view: View } | null;
  /** A login page with a credential form was read in this login (by the app or for the person). */
  sawLoginForm: boolean;
  /** The login window was already extended once for a late in-between page. */
  graceUsed: boolean;
  /**
   * Until when a sign-in address that shows no page the reader knows yet is waited on (a
   * single-page app still drawing its sign-in form), set when the first such page is seen.
   */
  lateLoginUntil: number | null;
  /** The end of the one bounded wait for a page still loading after a submit or a read's tap (awaitPageAfterAct). */
  afterActUntil: number | null;
  /** Set right before the app asks the host to type anything into the page in this step (a field or keypad keys). */
  typed: boolean;
  /** Set once a button was tapped or the page moved on or was submitted while a credential was in (credentialSent). */
  mayHaveSent: boolean;
  /** In auto, the site drew its picture puzzle in this step and the page was handed to the person (puzzleShows). */
  puzzleSeen: boolean;
  /** The sign-in form said "wrong CAPTCHA" before anything was typed or submitted: that notice is never trusted in this step. */
  captchaNoticeAtStart: boolean;
  /** The person submitted a sign-in form with a password field themselves (during the CAPTCHA prompt). */
  personSentPassword: boolean;
  /** The passwords, PINs and dates of birth the app typed in this step, also on a page that then changed mid-fill. */
  credentialTyped: Set<SecretField>;
  /**
   * The page asks again, after a send, for a credential already typed in this step (a second CAPTCHA
   * try, a form drawn again): a field the vault cannot give then does not keep its own code (runStep).
   */
  retypeAfterSend: boolean;
  /** Polls in a row on which the focused URL was a sign-in page; 2 or more: the person had a sign-in page. */
  preLoginPolls: number;
  /**
   * A hand-over login (ProviderAdapter.handsOverAfterFill, outside user_types): the app types the
   * saved fields once and then, as in user_types, waits on the URL and fills and taps nothing else.
   */
  handOver: boolean;
}

/** A login's password-submit count during a run, for a bank with an attempt-lock limit. */
interface LoginAttemptRun extends AttemptState {
  loginLabel: string;
  providerName: string;
  /** Why the login will not be tried again after this run, or null. */
  cause: BlockCause | null;
}

interface RunState {
  run: RefreshRun;
  steps: RefreshStep[];
  logins: Map<string, LoginTarget>;
  emit: (e: RefreshEvent) => void;
  signal: AbortSignal;
  knownWindows: Set<string>;
  /**
   * `${loginId} ${url}` of every navigation an adapter's next() asked for, so no such URL is
   * loaded twice in a login's session (the login page and recoverUrl addresses are not links from a
   * page and are not recorded).
   */
  navigated: Set<string>;
  /** Read steps of this run whose holdings were saved, by step id. */
  results: Map<string, ReadResult>;
  /** Set when a bank showed its security prompt: nothing else runs, the page stays as it is. */
  halted: boolean;
  /** Login steps of earlier runs of the day and of the parent chain, newest run first. */
  history: RefreshStep[];
  /** Password-submit counts of the logins in this run whose bank declares an attempt-lock limit. */
  attempts: Map<string, LoginAttemptRun>;
  /**
   * Logins of this run blocked because their last login failed in a way the bank may have counted
   * (failedLoginBlock), and logins whose login failed so in this run: the next run skips both until
   * the user clears them.
   */
  failed: Map<string, { loginLabel: string; providerName: string; limit: number }>;
  /** Numbers the run's traced waits (diag_wait), so a wait's end is matched to its start. */
  waitSeq: number;
}

/** What identifies the page the engine last looked at. */
interface PageState {
  loadId: string;
  navSeq: number;
  view: View;
  notice: PageNotice | undefined;
  origin: string;
  /** A short hash of the page markup, so a single-page app changing in place is noticed by the click guard. Never stored. */
  shape: string;
}

interface Read {
  page: ParsedPage;
  c: Classification;
  state: PageState;
}

/** A hand-over login's fill, across the polls of one login wait (handOverFill). */
interface HandOverFill {
  tries: number;
  looks: number;
  done: boolean;
  /** The load and address the fill typed into; a later load or address is the site's next step. */
  filledLoad: string | null;
  filledUrl: string | null;
  /** The last load and address the person was told about (handover_finish), so each is said once. */
  hinted: string | null;
}

/**
 * A hand-over fill types into a selector only when it names one element, and a password only into
 * a password box: the native fill takes the first match, and a box switched to text would show it.
 */
function oneFillTarget(doc: Document, selector: string, passwordBox: boolean): boolean {
  let all: NodeListOf<Element>;
  try {
    all = doc.querySelectorAll(selector);
  } catch {
    return false;
  }
  if (all.length !== 1) return false;
  return !passwordBox || (all[0].tagName === 'INPUT' && (all[0] as HTMLInputElement).type === 'password');
}

/**
 * The saved fields a login form names, in the order the engine types them: the vault field each
 * holds, the engine's fixed phrase for its fill, and whether it is a password (typed only into a
 * password box, and counted as a password submit where the provider limits them).
 */
const LOGIN_FIELDS = [
  { key: 'username', field: 'username', label: 'Fill username', password: false },
  { key: 'loginPassword', field: 'login_password', label: 'Fill login password', password: true },
  { key: 'dateOfBirth', field: 'date_of_birth', label: 'Fill date of birth', password: false },
  { key: 'password', field: 'password', label: 'Fill password', password: true },
] as const satisfies ReadonlyArray<{ key: keyof LoginForm; field: SecretField; label: string; password: boolean }>;
type LoginField = (typeof LOGIN_FIELDS)[number];

/** The fields of `form` that name a selector to fill. */
function fieldsOf(form: LoginForm | null): LoginField[] {
  if (!form) return [];
  return LOGIN_FIELDS.filter((f) => typeof form[f.key] === 'string' && form[f.key] !== '');
}

/** Ten distinct non-empty selectors, one per digit 0 to 9 (a page's own number keypad). */
function keypadOk(keys: unknown): keys is readonly string[] {
  return Array.isArray(keys) && keys.length === 10 && keys.every((k) => typeof k === 'string' && k !== '') && new Set(keys).size === 10;
}

/** The PIN typed on the page's keypad (LoginForm.passwordKeys), when the form names no password field. */
function keypadPassword(form: LoginForm | null): readonly string[] | null {
  return form && !form.password && keypadOk(form.passwordKeys) ? form.passwordKeys : null;
}

/** A password went in front of the provider in this step: counted, or typed into a field. */
function passwordIn(ctx: StepCtx): boolean {
  return ctx.passwordCounted || ctx.credentialsFilled.has('password') || ctx.credentialsFilled.has('login_password');
}

/** A secret the bank checks went into the page in this step: a password, a PIN, or a date of birth (Tata AIA). */
function credentialIn(ctx: StepCtx): boolean {
  return passwordIn(ctx) || ctx.credentialTyped.size > 0 || ctx.credentialsFilled.has('date_of_birth');
}

/**
 * A credential of this step may have reached the bank: one went in and then the app tapped a button,
 * the page moved on or was submitted (the person's tap, the site's own script), or the mode is
 * autofill or hand-over, where the person's tap is not seen. In auto a credential typed on a page that
 * never moved has not. The stricter reading wins: an OTP or PIN tap after the bank took the password
 * counts too.
 */
function credentialSent(ctx: StepCtx): boolean {
  return ctx.personSentPassword || (credentialIn(ctx) && (ctx.mayHaveSent || ctx.mode !== 'auto'));
}

type WaitOutcome = { outcome: 'answered'; value: string } | { outcome: 'page_moved_on' } | { outcome: 'timeout' } | { outcome: 'skipped' } | { outcome: 'resend' };

const SAME = (a: PageState, b: PageState) =>
  a.loadId === b.loadId && a.navSeq === b.navSeq && a.view === b.view && a.notice === b.notice;

export class RefreshEngine {
  private readonly host: RefreshHost;
  private readonly adapters: Map<string, ProviderAdapter>;
  private readonly store: RefreshStore;
  private readonly sink: ResultSink;
  private readonly prompter: UserPrompter;
  private readonly clock: Clock;
  private readonly newId: () => string;
  private readonly parseHtml: (html: string) => Document;
  private readonly opts: EngineOptions;

  constructor(deps: EngineDeps, opts: Partial<EngineOptions> = {}) {
    this.host = deps.host;
    this.adapters = new Map(deps.adapters.map((a) => [a.provider, a]));
    this.store = deps.store;
    this.sink = deps.sink;
    this.prompter = deps.prompter;
    this.clock = deps.clock ?? systemClock;
    this.newId = deps.newId ?? defaultId;
    this.parseHtml = deps.parseHtml ?? ((html) => new DOMParser().parseFromString(html, 'text/html'));
    this.opts = { ...DEFAULT_ENGINE_OPTIONS, ...opts };
  }

  /** A provider's read targets, from its adapter; none for a provider without one (its login fails as no_adapter). */
  private readonly targetsOf = (provider: string): readonly TargetKind[] => this.adapters.get(provider)?.targets ?? [];

  async run(input: RunInput): Promise<RunSummary> {
    const signal = input.signal ?? new AbortController().signal;
    const listener = input.onEvent;
    const emit = (e: RefreshEvent) => {
      if (!listener) return;
      try {
        listener(e);
      } catch {
        // A broken UI listener must not stop a refresh.
      }
    };

    let parentRunId: string | null = null;
    let planned;
    if (input.mode === 'retry_failed') {
      if (!input.parentRunId) throw new Error('retry_failed needs parentRunId');
      const parent = await this.store.getRun(input.parentRunId);
      if (!parent) throw new Error('parent run not found');
      if (parent.recordDate !== input.recordDate) throw new Error('parent run is for another day');
      parentRunId = parent.id;
      planned = planRetry(await this.store.listSteps(parent.id), input.logins, this.targetsOf);
    } else {
      planned = planFull(input.logins, this.targetsOf);
    }

    // Read before this run is stored, so the history holds only earlier runs.
    const history = await this.persist(() => loginStepHistory(this.store, input.recordDate, parentRunId));

    const runId = this.newId();
    const run: RefreshRun = {
      id: runId,
      recordDate: input.recordDate,
      mode: input.mode,
      parentRunId,
      status: 'running',
      startedAt: this.clock.now(),
      finishedAt: null,
    };
    const steps = materialize(runId, planned, this.newId);

    // Each login of this run whose bank locks after a few refused tries: its count and block,
    // so the summary names every blocked login, also those a stop or a security halt never reached.
    const attempts = new Map<string, LoginAttemptRun>();
    const inRun = new Set(planned.map((p) => p.loginId));
    for (const login of input.logins) {
      const adapter = this.adapters.get(login.provider);
      if (!inRun.has(login.id) || !adapter || attemptLimitOf(adapter) === null) continue;
      const policy = await this.persist(() => this.store.getLoginPolicy(login.id));
      const st = attemptState(adapter, login.id, policy, history, this.opts.maxCaptchaAttempts);
      if (!st) continue;
      const a: LoginAttemptRun = { ...st, loginLabel: login.label, providerName: adapter.displayName, cause: st.blocked };
      // Steps found in the history that this device did not run (another phone) join this device's
      // record, so a block or count seen once is kept on later days too.
      a.ledger.refusedSubmits = Math.min(MAX_REFUSED_SUBMITS, a.blocked ? Math.max(a.refused, a.limit - 1) : a.refused);
      a.refused = a.ledger.refusedSubmits;
      a.ledger.stepIds = [...a.ledger.stepIds, ...a.unknownStepIds].slice(-MAX_LEDGER_STEPS);
      a.unknownStepIds = [];
      if (a.blocked && a.blocked !== 'attempts_used') a.ledger.refusedWith ??= a.blocked;
      attempts.set(login.id, a);
    }
    // Any provider: a login whose last login failed in a way the bank may have counted is skipped until the user clears it.
    const failed = new Map<string, { loginLabel: string; providerName: string; limit: number }>();
    for (const login of input.logins) {
      const adapter = this.adapters.get(login.provider);
      if (!inRun.has(login.id) || !adapter || attempts.get(login.id)?.blocked) continue;
      // The policy (where a clear is recorded) is read only for a login the history says failed.
      if (!failedLoginBlock(login.id, null, history)) continue;
      const policy = await this.persist(() => this.store.getLoginPolicy(login.id));
      if (failedLoginBlock(login.id, policy, history)) {
        failed.set(login.id, { loginLabel: login.label, providerName: adapter.displayName, limit: attemptLimitOf(adapter) ?? 0 });
      }
    }
    // A blocked login's steps are stored already skipped, so the block is on record for other
    // devices even if this run is stopped, halted or cut off before it reaches that login.
    const blockedAt = this.clock.now();
    for (const s of steps) {
      const a = attempts.get(s.loginId);
      if (!a?.blocked && !failed.has(s.loginId)) continue;
      // This device's own marker: known to its record, so it never reads as another device's block.
      if (s.kind === 'login' && a) a.ledger.stepIds = [...a.ledger.stepIds, s.id].slice(-MAX_LEDGER_STEPS);
      s.status = 'skipped';
      s.errorCode = s.kind === 'login' ? 'login_blocked' : 'login_failed';
      s.finishedAt = blockedAt;
    }

    await this.persist(() => this.store.createRun(run, steps));

    const rs: RunState = {
      run,
      steps,
      logins: new Map(input.logins.map((l) => [l.id, l])),
      emit,
      signal,
      knownWindows: new Set(),
      navigated: new Set(),
      results: new Map(),
      halted: false,
      history,
      attempts,
      failed,
      waitSeq: 0,
    };
    emit({
      type: 'run_started',
      at: this.clock.now(),
      runId,
      recordDate: run.recordDate,
      mode: run.mode,
      parentRunId,
      steps: steps.map((s) => this.view(rs, s)),
    });

    let storeError: unknown = null;
    try {
      // The stores keep a new step's skip reason and finish time (Supabase: error_code and
      // finished_at on insert), so only this device's record of each blocked login is written.
      for (const [loginId, a] of attempts) {
        if (a.blocked || failed.has(loginId)) await this.writeAttemptsTo(loginId, a);
      }
      try {
        for (const w of await this.host.windows(signal)) rs.knownWindows.add(w.id);
        // The user watches everything automation does: the bank page is shown now and never hidden.
        await this.host.setVisible(true);
        emit({ type: 'provider_page', at: this.clock.now(), runId, visible: true, origin: null });
      } catch (e) {
        if (e instanceof RefreshStoreError) throw e;
        // Without a visible host nothing can run; every step is skipped below.
        await this.skipRemaining(rs, 'host_error');
      }

      const groups = groupByLogin(steps);
      for (let g = 0; g < groups.length; g++) {
        if (signal.aborted || rs.halted) break;
        const group = groups[g];
        if (group.every((s) => s.status !== 'pending')) continue;
        if (g > 0) {
          try {
            await this.clock.sleep(this.opts.betweenLoginsMs, signal);
          } catch {
            break;
          }
        }
        await this.runGroup(rs, group);
      }
      if (signal.aborted) await this.skipRemaining(rs, 'cancelled');
      if (rs.halted) await this.skipRemaining(rs, 'security_prompt');
    } catch (e) {
      if (!(e instanceof RefreshStoreError)) throw e;
      storeError = e;
    }

    const status: RunStatus = signal.aborted
      ? 'cancelled'
      : steps.every((s) => s.status === 'done')
        ? 'done'
        : 'partial';
    const finishedAt = this.clock.now();
    run.status = status;
    run.finishedAt = finishedAt;
    try {
      await this.persist(() => this.store.updateRun(runId, { status, finishedAt }));
    } catch (e) {
      storeError ??= e;
    }
    const summary = this.summary(rs);
    emit({ type: 'run_finished', at: finishedAt, runId, summary });
    if (storeError) throw storeError;
    return summary;
  }

  /** Retries one store write; when it keeps failing the run stops with RefreshStoreError. */
  private async persist<T>(write: () => Promise<T>, attempts = this.opts.storeAttempts): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await write();
      } catch {
        if (attempt >= attempts) throw new RefreshStoreError();
        await this.clock.sleep(200 * attempt);
      }
    }
  }

  // ---- groups and steps -----------------------------------------------------

  private async runGroup(rs: RunState, group: RefreshStep[]): Promise<void> {
    const [loginStep, ...rest] = group;
    const login = rs.logins.get(loginStep.loginId);
    const adapter = login ? this.adapters.get(login.provider) : undefined;
    if (!login || !adapter || loginStep.kind !== 'login') {
      await this.finishStep(rs, loginStep, 'failed', 'no_adapter');
      for (const s of rest) await this.finishStep(rs, s, 'skipped', 'login_failed');
      return;
    }

    const policy = await this.persist(() => this.store.getLoginPolicy(login.id));
    const attempts = rs.attempts.get(login.id) ?? null;
    if (attempts && !attempts.blocked) await this.refreshAttempts(rs, login, adapter, attempts);
    if (attempts?.blocked || rs.failed.has(login.id)) {
      // Stored skipped at run start; kept here as a second guard. The bank refused this login before,
      // the tries the app allows itself are used, or its last login failed so the bank may have counted it: the password is not
      // submitted again, whatever the run mode, until the user clears the login.
      await this.finishStep(rs, loginStep, 'skipped', 'login_blocked');
      for (const s of rest) await this.finishStep(rs, s, 'skipped', 'login_failed');
      return;
    }
    if (attempts) {
      // This step joins the record before it runs.
      attempts.ledger.stepIds = [...attempts.ledger.stepIds, loginStep.id].slice(-MAX_LEDGER_STEPS);
      await this.writeAttempts(rs, login.id);
    }
    // Auto is auto for every provider: a hand-over one (handsOverAfterFill) hands over in autofill only.
    const mode: LoginMode = effectiveLoginMode(login.loginMode, adapter.maxLoginMode, policy);
    const loginCtx = this.newCtx(rs, loginStep, login, adapter, mode);
    rs.emit({
      type: 'login_mode',
      at: this.clock.now(),
      runId: rs.run.id,
      stepId: loginStep.id,
      loginId: login.id,
      requested: login.loginMode,
      used: mode,
    });

    const loginCode = await this.runStep(loginCtx, () => this.doLogin(loginCtx));
    if (attempts && loginCode !== null) {
      if (isRefusal(loginCode)) {
        attempts.ledger.refusedWith = loginCode;
        attempts.cause = loginCode;
        await this.writeAttempts(rs, login.id);
      } else if (loginCode === 'login_blocked') {
        attempts.cause = 'attempts_used';
      }
    }
    if (loginCode !== null && blocksNextRun(loginCode) && !rs.failed.has(login.id)) {
      rs.failed.set(login.id, { loginLabel: login.label, providerName: adapter.displayName, limit: attemptLimitOf(adapter) ?? 0 });
    }
    if (loginCode !== null) {
      const skipCode: ErrorCode =
        loginCode === 'cancelled' ? 'cancelled' : loginCode === 'security_prompt' ? 'security_prompt' : loginCode === 'page_dialog' ? 'page_dialog' : 'login_failed';
      for (const s of rest) await this.finishStep(rs, s, 'skipped', skipCode);
      return;
    }

    for (let i = 0; i < rest.length; i++) {
      const step = rest[i];
      if (rs.signal.aborted) return;
      const target = step.target;
      if (step.kind !== 'read' || target === null || !adapter.targets.includes(target)) {
        await this.finishStep(rs, step, 'failed', 'no_adapter');
        continue;
      }
      const ctx = this.newCtx(rs, step, login, adapter, 'auto');
      // Each target is saved as soon as it is read, so a later failure cannot lose it.
      const code = await this.runStep(ctx, async () => {
        const holdings = await this.doRead(ctx, target);
        await this.saveHoldings(ctx, target, holdings);
      });
      if (code === 'session_lost' || code === 'security_prompt' || code === 'locked' || code === 'cancelled' || code === 'page_dialog') {
        const skipCode: ErrorCode =
          code === 'cancelled' ? 'cancelled' : code === 'security_prompt' ? 'security_prompt' : code === 'page_dialog' ? 'page_dialog' : 'login_failed';
        for (const s of rest.slice(i + 1)) await this.finishStep(rs, s, 'skipped', skipCode);
        return;
      }
    }
    await this.logout(rs, login, adapter, rest[rest.length - 1] ?? loginStep);
  }

  /**
   * Best effort: the adapter's logout clicks, after the login's reads are saved. At most
   * MAX_LOGOUT_CLICKS, or the adapter's maxLogoutClicks up to MAX_LOGOUT_CLICKS_CAP, each on a
   * page read just before it and guarded like any click. A logout
   * that goes wrong changes no step and no run outcome. A security prompt seen here is handled
   * as anywhere else: nothing on it is clicked, the run halts and the login is capped.
   * A page still loading once the settle is over is left alone, unread: the run does not wait
   * pageLoadMs (meant for a slow login page) for a page the bank shows after a logout click
   * (PNB's logged-out page kept the v0.1.7 run waiting for minutes after its last step).
   */
  private async logout(rs: RunState, login: LoginTarget, adapter: ProviderAdapter, step: RefreshStep): Promise<void> {
    if (!adapter.logout || rs.halted || rs.signal.aborted) return;
    const ctx = this.newCtx(rs, step, login, adapter, 'auto');
    // A read here never waits for a loading page: the host's refusal ends the logout at once.
    ctx.pageLoadMs = 0;
    let last: { selector: string; state: PageState } | null = null;
    const m = adapter.maxLogoutClicks;
    const maxClicks = typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= MAX_LOGOUT_CLICKS_CAP ? m : MAX_LOGOUT_CLICKS;
    for (let round = 0; round < maxClicks; round++) {
      try {
        // perform() settled after the previous click: later rounds do not wait a second time.
        if (round === 0) await this.settle(ctx);
        // Only a page whose URL is a logged-in one is read (PNB's logged-out page has one; its hook
        // clicks nothing there). The URL (native, no script) is checked even on a page still loading,
        // so a security prompt the bank sends the window to is still seen.
        const url = await this.focusedUrl(ctx);
        const st = url && this.isAllowedUrl(adapter, url) ? adapter.urlState(url) : 'unknown';
        if (st === 'security_prompt') fail('security_prompt');
        // A page still loading (in the window focusedUrl left focused) is never read.
        const idle = await this.host.waitFor({ kind: 'idle' }, 0, ctx.run.signal);
        if (!idle || st !== 'post_login') return;
        const r = await this.read(ctx);
        if (r.c.view === 'security_prompt') fail('security_prompt');
        const action = adapter.logout(r.page, r.c);
        if (!action || action.type !== 'click' || typeof action.selector !== 'string') return;
        // The same click on the same page did nothing: never click it again.
        if (last && last.selector === action.selector && SAME(last.state, r.state)) return;
        const el = r.page.doc.querySelector(action.selector);
        if (!el || !isTargetActionable(el)) return;
        last = { selector: action.selector, state: r.state };
        await this.perform(ctx, action, r.state);
      } catch (e) {
        if (e instanceof RefreshStoreError) throw e;
        if (e instanceof StepFailure && e.code === 'security_prompt' && !rs.signal.aborted) {
          rs.halted = true;
          await this.onSecurityPrompt(ctx);
        }
        return;
      }
    }
  }

  private newCtx(run: RunState, step: RefreshStep, login: LoginTarget, adapter: ProviderAdapter, mode: LoginMode): StepCtx {
    return {
      run,
      step,
      login,
      adapter,
      mode,
      credentialsFilled: new Set(),
      loginDeadline: null,
      pageLoadMs: this.opts.pageLoadMs,
      pageLoadTimedOut: false,
      otp: { deadline: null, attempts: 0, lastValue: null, resends: 0 },
      captcha: { deadline: null, attempts: 0, lastValue: null, resends: 0 },
      accepted: false,
      passwordCounted: false,
      tapped: new Map(),
      loginSubmits: 0,
      clickCount: new Map(),
      lastClicked: null,
      sawLoginForm: false,
      graceUsed: false,
      lateLoginUntil: null,
      afterActUntil: null,
      typed: false,
      mayHaveSent: false,
      puzzleSeen: false,
      captchaNoticeAtStart: false,
      personSentPassword: false,
      credentialTyped: new Set(),
      retypeAfterSend: false,
      preLoginPolls: 0,
      handOver: step.kind === 'login' && mode === 'autofill' && adapter.handsOverAfterFill === true,
    };
  }

  // ---- password submits on banks that lock after a few refused tries (attempts.ts) ----

  private attemptsOf(ctx: StepCtx): LoginAttemptRun | null {
    return ctx.step.kind === 'login' ? (ctx.run.attempts.get(ctx.login.id) ?? null) : null;
  }

  /** Password submits this step may still make. Infinity for a bank with no limit. */
  private submitsLeft(ctx: StepCtx): number {
    const a = this.attemptsOf(ctx);
    return a ? Math.max(0, a.limit - 1 - a.ledger.refusedSubmits) : Infinity;
  }

  /** Records a password submit before it can happen, so a failed write submits nothing. */
  private async countPasswordSubmit(ctx: StepCtx): Promise<void> {
    const a = this.attemptsOf(ctx);
    if (!a) return;
    a.ledger.refusedSubmits += 1;
    a.refused = a.ledger.refusedSubmits;
    ctx.passwordCounted = true;
    await this.writeAttempts(ctx.run, ctx.login.id);
  }

  /** Takes back a count whose password was never typed (the vault refused it before the host typed). */
  private async uncountPasswordSubmit(ctx: StepCtx, wasCounted: boolean): Promise<void> {
    const a = this.attemptsOf(ctx);
    if (!a) return;
    a.ledger.refusedSubmits = Math.max(0, a.ledger.refusedSubmits - 1);
    a.refused = a.ledger.refusedSubmits;
    ctx.passwordCounted = wasCounted;
    await this.writeAttempts(ctx.run, ctx.login.id);
  }

  /** The bank took the password this step filled (the next page was the OTP page, or logged in): the count starts again. */
  private async markAccepted(ctx: StepCtx): Promise<void> {
    const a = this.attemptsOf(ctx);
    // Only a step that put a password in front of the bank proves acceptance (a session reused from
    // an earlier login reaches the logged-in page with no submit at all).
    if (!a || ctx.accepted || !passwordIn(ctx)) return;
    ctx.accepted = true;
    a.ledger = { refusedSubmits: 0, stepIds: [], settledStepId: ctx.step.id, refusedWith: null };
    a.refused = 0;
    a.cause = null;
    await this.writeAttempts(ctx.run, ctx.login.id);
  }

  /**
   * Reads the history again right before the login: another device may have run (and been refused
   * by) this bank since this run started. Only ever makes the state stricter.
   */
  private async refreshAttempts(rs: RunState, login: LoginTarget, adapter: ProviderAdapter, a: LoginAttemptRun): Promise<void> {
    const history = await this.persist(() => loginStepHistory(this.store, rs.run.recordDate, rs.run.parentRunId));
    const policy = await this.persist(() => this.store.getLoginPolicy(login.id));
    const own = new Set(rs.steps.map((s) => s.id));
    const fresh = attemptState(adapter, login.id, policy, history.filter((s) => !own.has(s.id)), this.opts.maxCaptchaAttempts);
    if (!fresh || (!fresh.blocked && fresh.refused <= a.refused)) return;
    a.ledger.stepIds = [...new Set([...a.ledger.stepIds, ...fresh.unknownStepIds])].slice(-MAX_LEDGER_STEPS);
    a.refused = Math.min(MAX_REFUSED_SUBMITS, Math.max(a.refused, fresh.refused, fresh.blocked ? a.limit - 1 : 0));
    a.ledger.refusedSubmits = a.refused;
    if (fresh.blocked) {
      a.blocked = fresh.blocked;
      a.cause = fresh.blocked;
      if (fresh.blocked !== 'attempts_used') a.ledger.refusedWith ??= fresh.blocked;
    }
    await this.writeAttemptsTo(login.id, a);
  }

  private async writeAttempts(rs: RunState, loginId: string): Promise<void> {
    const a = rs.attempts.get(loginId);
    if (a) await this.writeAttemptsTo(loginId, a);
  }

  private async writeAttemptsTo(loginId: string, a: LoginAttemptRun): Promise<void> {
    const loginAttempts = copyLedger(a.ledger);
    await this.persist(async () => {
      const cur = await this.store.getLoginPolicy(loginId);
      await this.store.setLoginPolicy({ ...(cur ?? basePolicy(loginId)), loginAttempts });
    });
  }

  /** Runs one step and records its outcome. Returns null on success, else the error code. */
  private async runStep(ctx: StepCtx, body: () => Promise<void>): Promise<ErrorCode | null> {
    const { run: rs, step } = ctx;
    if (rs.signal.aborted) {
      await this.finishStep(rs, step, 'skipped', 'cancelled');
      return 'cancelled';
    }
    await this.setStatus(rs, step, { status: 'running', startedAt: this.clock.now() });
    let code: ErrorCode | null = null;
    try {
      await body();
    } catch (e) {
      if (e instanceof RefreshStoreError) throw e;
      if (rs.signal.aborted || (isAbortError(e) && rs.signal.aborted)) code = 'cancelled';
      else if (e instanceof StepFailure) code = e.code;
      // The resolver refused this value before it reached the page (vault locked, a row that does not
      // decrypt, or no saved row): earlier fields of the same step may already be typed.
      else if (e instanceof SecretUnavailableError) code = e.code;
      // The host refused the control itself before acting (missing, or not drawn on the real
      // layout): the page is not the one the adapter expects.
      else if (e instanceof TargetRefusedError || e instanceof KeypadInterruptedError) code = 'layout_changed';
      // The bank showed a dialog the app left to the person: the login stops (see the stop lists).
      else if (e instanceof PageDialogError) code = 'page_dialog';
      // The bank's server sent the window to its maintenance page (refused): the bank is down.
      else if (e instanceof ProviderMaintenanceError) code = 'provider_maintenance';
      else code = 'host_error';
      // A login step whose credential may have reached the bank and that failed with a code that does
      // not say how the bank answered is recorded as login_unconfirmed: the bank may have counted it, so
      // it blocks the next run (attempts.ts) and is counted (kupraki, 26 Dec 2026).
      const own = OWN_CODE_AFTER_PASSWORD.includes(code) && !(VAULT_CODES.includes(code) && (ctx.retypeAfterSend || ctx.personSentPassword));
      if (step.kind === 'login' && credentialSent(ctx) && !own) code = 'login_unconfirmed';
      // Kept from before: session_open and provider_maintenance mean no password went in (attempts.ts
      // does not count them), so a step that typed one, sent or not, is recorded as login_unconfirmed.
      if (step.kind === 'login' && credentialIn(ctx) && (code === 'session_open' || code === 'provider_maintenance')) code = 'login_unconfirmed';
      // The host's own fixed code for the refusal, for the refresh log (host_error alone hides it).
      const native = nativeCodeOf(e);
      if (native) rs.emit({ type: 'diag_native', at: this.clock.now(), runId: rs.run.id, stepId: step.id, code: native });
    } finally {
      // The step's OTP / CAPTCHA values go now, whatever happened.
      ctx.otp.lastValue = null;
      ctx.captcha.lastValue = null;
    }
    if (code === 'security_prompt') rs.halted = true;
    if (code === null) await this.finishStep(rs, step, 'done', null);
    else await this.finishStep(rs, step, 'failed', code);
    // The step is recorded as failed(security_prompt) before the cap is written, so the
    // stop is on record even if the cap write then fails.
    if (code === 'security_prompt') await this.onSecurityPrompt(ctx);
    return code;
  }

  /**
   * The bank showed its security prompt (HDFC: "Please reset your password").
   * Nothing on it is clicked. The run stops here so the page stays exactly as
   * the bank left it for the user, the same bank session is not used again, and
   * the login is capped at user_types for the cool-off.
   */
  private async onSecurityPrompt(ctx: StepCtx): Promise<void> {
    const policy = capAfterSecurityPrompt(ctx.login.id, this.clock.now(), this.opts.coolOffMs);
    // Told to the UI first, so it can keep the cap in its local cache even if the store is down.
    ctx.run.emit({
      type: 'login_mode_lowered',
      at: this.clock.now(),
      runId: ctx.run.run.id,
      loginId: ctx.login.id,
      to: 'user_types',
      raiseBlockedUntil: policy.raiseBlockedUntil as number,
    });
    const ledger = ctx.run.attempts.get(ctx.login.id)?.ledger;
    await this.persist(async () => {
      // Keep the login's password-submit record: the cap replaces only the mode fields.
      const loginAttempts = ledger ? copyLedger(ledger) : (await this.store.getLoginPolicy(ctx.login.id))?.loginAttempts;
      await this.store.setLoginPolicy(loginAttempts ? { ...policy, loginAttempts } : policy);
    }, this.opts.storeAttempts + 2);
  }

  // ---- login ----------------------------------------------------------------

  private async doLogin(ctx: StepCtx): Promise<void> {
    const { adapter } = ctx;
    this.assertAllowedUrl(adapter, adapter.loginUrl);
    this.act(ctx, `Open ${adapter.displayName} login page`);
    // A fresh login replaces whatever the window showed, so this one navigation is unguarded.
    await this.host.navigate(adapter.loginUrl, null, ctx.run.signal);
    // Each login opens in a new native session, so the window it just used is new; it is not a tab the
    // bank opened. Only that window: a popup the login page opens while loading must still be followed.
    try {
      const own = (await this.host.windows(ctx.run.signal)).find((w) => w.focused);
      if (own) ctx.run.knownWindows.add(own.id);
    } catch (e) {
      // The page opened; without the list the usual new-tab check still runs. Aborts still stop the step.
      if (isAbortError(e)) throw e;
    }
    await this.settle(ctx);
    // A logged-in page before anyone logged in is a session left open (another login's, perhaps):
    // reading it could save that person's data under this login. Native URL only; nothing is read.
    const startUrl = await this.focusedUrl(ctx);
    if (startUrl && this.isAllowedUrl(adapter, startUrl) && adapter.urlState(startUrl) === 'post_login') fail('session_open');
    if (ctx.mode === 'user_types' || ctx.handOver) {
      // Nothing is injected into the login page (a hand-over login: only its saved fields, once):
      // wait on the native URL alone until the bank shows a logged-in page.
      await this.waitForPostLoginUrl(ctx);
    }
    await this.drive(ctx, { kind: 'login', mode: ctx.mode });
    // No login form was ever on the page: a login that still ended logged in was a session left
    // open (it can arrive late, by the bank's own client-side redirect). Never read on in it. A
    // hand-over login made the same check on the URL, as user_types does.
    if (ctx.mode !== 'user_types' && !ctx.handOver && !ctx.sawLoginForm) fail('session_open');
  }

  /**
   * user_types: the user types and taps on the bank page. Only host.windows() (native) is used.
   * A hand-over login also types the saved fields once, when its sign-in form shows (handOverFill).
   */
  private async waitForPostLoginUrl(ctx: StepCtx): Promise<void> {
    const deadline = this.loginDeadline(ctx);
    // A hand-over login tells the person, in turn: that the app fills when the sign-in form shows
    // (handover_wait), that it filled and the rest is theirs (handover_filled), that the page moved
    // on after the fill, to an OTP step or an emptied form (handover_finish), or that it could not
    // fill and they type the login (handover_not_filled).
    await this.needsUser(ctx, 'login', false, 1, 1, deadline, undefined, undefined, ctx.handOver ? 'handover_wait' : undefined);
    const fill: HandOverFill = { tries: 0, looks: 0, done: false, filledLoad: null, filledUrl: null, hinted: null };
    for (;;) {
      const win = await this.focusedWindow(ctx);
      const url = win?.url ?? null;
      if (url && this.isAllowedUrl(ctx.adapter, url) && ctx.adapter.urlState(url) === 'security_prompt') {
        this.cleared(ctx, 'page_moved_on');
        fail('security_prompt');
      }
      // A sign-in page seen on two polls in a row was a page to sign in on, not a redirect the bank
      // passed through with a session already open.
      if (url && this.isAllowedUrl(ctx.adapter, url) && ctx.adapter.urlState(url) === 'pre_login') ctx.preLoginPolls += 1;
      else if (ctx.preLoginPolls < 2) ctx.preLoginPolls = 0;
      // Typed only on a page whose URL is the provider's sign-in page, never on one the URL does not place.
      let justFilled = false;
      if (ctx.handOver && !fill.done && url && this.isAllowedUrl(ctx.adapter, url) && ctx.adapter.urlState(url) === 'pre_login') {
        await this.handOverFill(ctx, fill, deadline);
        // The window was read before the fill: compare a later poll's, never this one's.
        justFilled = fill.filledLoad !== null;
      }
      // After the fill, a new load or a new address of a page not yet logged in is the site's next
      // step (an OTP page) or its form shown again, empty (a refused CAPTCHA or password): say so
      // once for each. A step drawn in place is covered by the filled hint. Nothing is typed again.
      if (ctx.handOver && !justFilled && fill.filledLoad !== null && win && url && this.isAllowedUrl(ctx.adapter, url) && ctx.adapter.urlState(url) !== 'post_login') {
        const where = `${win.loadId} ${url}`;
        if ((win.loadId !== fill.filledLoad || url !== fill.filledUrl) && where !== fill.hinted) {
          fill.hinted = where;
          await this.needsUser(ctx, 'login', false, 1, 1, deadline, undefined, undefined, 'handover_finish');
        }
      }
      if (url && this.isAllowedUrl(ctx.adapter, url) && ctx.adapter.urlState(url) === 'post_login') {
        // Logged in without ever showing a sign-in page: a session was still open (perhaps
        // another login's, reached by a late client-side redirect). Nothing is read.
        if (ctx.preLoginPolls < 2) {
          this.cleared(ctx, 'page_moved_on');
          fail('session_open');
        }
        this.cleared(ctx, 'answered');
        await this.setStatus(ctx.run, ctx.step, { status: 'running' });
        await this.settle(ctx);
        return;
      }
      const left = deadline - this.clock.now();
      if (left <= 0) {
        this.cleared(ctx, 'timeout');
        fail('login_timeout');
      }
      await this.clock.sleep(Math.min(this.opts.pollMs, left), ctx.run.signal);
    }
  }

  /**
   * A hand-over login's one fill, tried on a poll while the URL is the sign-in page: when the page
   * shows the adapter's sign-in form, each saved field it names is typed, under the page lock, on
   * the page the engine read (fillOnSamePage), and nothing is tapped. The person then sees that the
   * login is filled and finishes it on the page.
   * Fails closed, whatever the adapter returns:
   * - the page must be the sign-in page by its URL and its markup (view login, no locked notice);
   * - each named selector must match exactly one element, and the password's must be a password box,
   *   on the page read here and again on the page the host types on;
   * - a page still loading or with no form yet is looked at again on every poll; a page that changed
   *   mid-fill is filled again in full, at most HANDOVER_FILL_TRIES times; a form whose fields fail
   *   the checks above is looked at at most HANDOVER_FILL_TRIES times;
   * - a field not drawn, a blocker, a refused lock, a refused-login notice, or the tries or looks
   *   used up types nothing more, and the person is told to type the login (handover_not_filled);
   * - a security prompt stops the login (capped as anywhere); a vault that cannot give a value fails
   *   the step; any other host error fails the step.
   */
  private async handOverFill(ctx: StepCtx, fill: HandOverFill, deadline: number): Promise<void> {
    const giveUp = async () => {
      fill.done = true;
      await this.needsUser(ctx, 'login', false, 1, 1, deadline, undefined, undefined, 'handover_not_filled');
    };
    if (fill.tries >= HANDOVER_FILL_TRIES || fill.looks >= HANDOVER_FILL_TRIES) return giveUp();
    let r: Read;
    try {
      r = await this.read(ctx, ctx.run.signal, false);
    } catch (e) {
      // Still loading, or a page the engine does not fill on (another origin, maintenance): look again.
      if (e instanceof StepFailure) return;
      throw e;
    }
    if (r.c.view === 'security_prompt') {
      this.cleared(ctx, 'page_moved_on');
      fail('security_prompt');
    }
    if (r.c.notice === 'locked') fail('locked');
    // A sign-in page that says the login was refused or is locked out: the saved login is not typed.
    if (r.c.notice === 'bad_credentials') return giveUp();
    // The snapshot must be of the sign-in page too, not of a page the site moved to since the URL poll.
    if (r.c.view !== 'login' || ctx.adapter.urlState(r.page.url) !== 'pre_login') return;
    const form = ctx.adapter.loginForm(r.page, r.c);
    // A PIN on the page's own keypad (passwordKeys) is never typed here: the person types it.
    const present = fieldsOf(form);
    // No form yet (an intro with the site's own Login, a field still drawing): wait for it.
    if (!form || present.length === 0) return;
    // A form whose fields the engine will not type into (two matches, a password box shown as text).
    if (!present.every((f) => oneFillTarget(r.page.doc, form[f.key] as string, f.password))) {
      fill.looks += 1;
      return;
    }
    ctx.sawLoginForm = true;
    fill.tries += 1;
    // Checked again on the page the host types on: it may have re-rendered since the read above.
    const stillFits = (f: LoginField) => (now: Read) => {
      if (now.c.view !== 'login' || now.c.notice !== undefined || ctx.adapter.urlState(now.page.url) !== 'pre_login') return false;
      const again = ctx.adapter.loginForm(now.page, now.c);
      return again?.[f.key] === form[f.key] && oneFillTarget(now.page.doc, form[f.key] as string, f.password);
    };
    let filled = false;
    try {
      filled = await this.withPageLock(ctx, async () => {
        for (const f of present) {
          if (!(await this.fillOnSamePage(ctx, r.state, form[f.key] as string, secretRef(ctx.login.id, f.field), f.label, { fits: stillFits(f) }))) return false;
        }
        // Marked only once every field is in: a page that changed mid-fill is filled again in full.
        for (const f of present) ctx.credentialsFilled.add(f.field);
        return true;
      });
    } catch (e) {
      if (e instanceof SecretUnavailableError) throw e;
      if (e instanceof StepFailure && e.code === 'security_prompt') throw e;
      // A field gone or not drawn, a blocker showing, the lock refused: type nothing more.
      if (e instanceof StepFailure || e instanceof NotOnScreenError || e instanceof TargetRefusedError || e instanceof PageLockError) return giveUp();
      throw e;
    }
    if (!filled) return;
    fill.done = true;
    fill.filledLoad = r.state.loadId;
    fill.filledUrl = r.page.url;
    await this.needsUser(ctx, 'login', false, 1, 1, deadline, undefined, undefined, 'handover_filled');
  }

  // ---- the navigation loop --------------------------------------------------

  /** Classify, act once, re-read, until the goal's page is reached. Returns that page. */
  private async drive(ctx: StepCtx, goal: Goal): Promise<ParsedPage> {
    return (await this.driveRead(ctx, goal)).page;
  }

  /** As drive, returning the whole read (page, classification and state). */
  private async driveRead(ctx: StepCtx, goal: Goal): Promise<Read> {
    let recovered = false;
    // The last click and the page it was made on, so a click that changes nothing is not repeated.
    let lastClick: { selector: string; state: PageState; waited: boolean; answering: boolean; label: string | null } | null = null;
    // Navigations the adapter asked for in this search for the goal's page (capped per search;
    // each URL is also loaded at most once per login, claimUrl); recoverUrl's one is counted apart,
    // by `recovered`.
    let navigates = 0;
    // A search for one group's page counts the taps of each control (MAX_TAPS_PER_GROUP_SEARCH).
    const groupTaps = goal.kind === 'read' && goal.target.group !== undefined ? new Map<string, number>() : null;
    for (let round = 0; round < this.opts.maxRoundsPerStep; round++) {
      // Let a navigation in flight (the user pressed Enter on the page) finish before judging the page.
      await this.settle(ctx);
      const r = await this.read(ctx);
      const { page, c } = r;

      // Defence in depth: the engine itself stops on a security prompt, whatever the adapter returns.
      if (c.view === 'security_prompt') fail('security_prompt');
      if (c.notice === 'locked') fail('locked');
      if (c.notice === 'bad_credentials') fail('login_rejected');
      if (goal.kind === 'login' && c.passwordAccepted === true) await this.markAccepted(ctx);

      const tappedHere = ctx.tapped.get(docKey(r.state));
      const asked: Goal = goal.kind === 'login' ? { ...goal, tapped: tappedHere ? [...tappedHere] : [] } : goal;
      const next = ctx.adapter.next(asked, page, c);
      switch (next.type) {
        case 'click':
          if (lastClick && lastClick.selector === next.selector && SAME(lastClick.state, r.state) && lastClick.state.shape === r.state.shape) {
            // The same click on the same page did nothing (a blocked new tab, a refused or hover-only
            // target). Give a slow page the bounded response time once, then stop instead of clicking again.
            if (lastClick.waited) fail('layout_changed');
            lastClick.waited = true;
            await this.awaitResponse(ctx, r.state);
            continue;
          }
          if (lastClick && !lastClick.answering && lastClick.selector === next.selector && SAME(lastClick.state, r.state) && lastClick.state.shape !== r.state.shape) {
            // The same document is still changing after this tap (a single-page app drawing its next
            // page in place: Canara's Account summary, emulator run of 2026-12-26, tapped five times in
            // one second). Wait, bounded, until the page is another or the adapter asks something else,
            // once per tap, before tapping again.
            lastClick.answering = true;
            const sel = next.selector;
            // A control whose own text changed with the tap answered it (Groww's column switch steps one
            // column per tap, emulator run of 2026-12-26): tapped again at once, bounded by MAX_CLICKS_PER_DOC.
            const label = lastClick.label;
            await this.awaitResponse(ctx, r.state, (x) => {
              if (controlText(x.page.doc, sel) !== label) return true;
              const t = ctx.tapped.get(docKey(x.state));
              const d = ctx.adapter.next(goal.kind === 'login' ? { ...goal, tapped: t ? [...t] : [] } : goal, x.page, x.c);
              return !(d.type === 'click' && d.selector === sel);
            });
            continue;
          }
          {
            // However the page changes in between (a clock, a carousel, a toggle), one control is
            // clicked at most a few times on one document.
            const key = `${docKey(r.state)}|${next.selector}`;
            const repeat = ctx.lastClicked?.key === key && ctx.lastClicked.view === r.state.view;
            const count = repeat ? (ctx.clickCount.get(key) ?? 0) + 1 : 1;
            if (count > MAX_CLICKS_PER_DOC) fail('layout_changed');
            ctx.clickCount.set(key, count);
            ctx.lastClicked = { key, view: r.state.view };
          }
          if (groupTaps) {
            const taps = (groupTaps.get(next.selector) ?? 0) + 1;
            if (taps > MAX_TAPS_PER_GROUP_SEARCH) fail('layout_changed');
            groupTaps.set(next.selector, taps);
          }
          lastClick = { selector: next.selector, state: r.state, waited: false, answering: false, label: controlText(r.page.doc, next.selector) };
          const tappedNow = await this.perform(ctx, next, r.state);
          // A tap the host refused is not one the page is answering: no answering wait for it.
          if (!tappedNow) lastClick.answering = true;
          if (tappedNow) {
            // Told to the adapter only once the host really clicked (a refused click is not a tap).
            if (!ctx.tapped.has(docKey(r.state))) ctx.tapped.set(docKey(r.state), new Set());
            (ctx.tapped.get(docKey(r.state)) as Set<string>).add(next.selector);
          }
          continue;
        case 'navigate':
          // A bank that keeps answering an adapter's navigation with a page that asks for it again
          // is stopped after a few loads, not maxRoundsPerStep rounds. The same URL is never loaded
          // twice in a login's session: a bank whose links are single-use (PNB) ends the session on
          // the second request. A navigation the host refused still counts (fails closed: a refusal
          // after the page script ran cannot prove nothing was requested).
          if (++navigates > MAX_NAVIGATES_PER_STEP) fail('layout_changed');
          this.claimUrl(ctx, next.url);
          await this.perform(ctx, next, r.state);
          continue;
        case 'waitFor':
          await this.perform(ctx, next, r.state);
          continue;
        case 'ready':
          if (goal.kind === 'login') await this.markAccepted(ctx);
          return r;
        case 'blocked': {
          if (next.reason === 'security_prompt') fail('security_prompt');
          if (next.reason === 'locked') fail('locked');
          if (next.reason === 'session_lost') fail('session_lost');
          // A sign-in page a single-page app has not drawn yet (its empty frame after the load went
          // idle): waited on, bounded, before anything was typed. Any other unknown page still stops.
          if (goal.kind === 'login' && next.reason === 'unknown_page' && (await this.awaitLateLoginPage(ctx, r))) continue;
          // A page still loading after this step submitted (Canara's dashboard right after Submit OTP):
          // waited on once, bounded. Nothing is typed or tapped meanwhile.
          if (goal.kind === 'login' && next.reason === 'unknown_page' && (await this.awaitPageAfterAct(ctx, r, goal))) continue;
          // The same after a tap this read step made (Canara's loader over the page after Term deposits).
          if (goal.kind !== 'login' && next.reason === 'unknown_page' && ctx.clickCount.size > 0 && (await this.awaitPageAfterAct(ctx, r, goal))) continue;
          // An unrecognized page during a read: go back to a known logged-in page once, then retry.
          const back = goal.kind !== 'login' && !recovered ? ctx.adapter.recoverUrl(c.layout) : null;
          if (!back) fail('layout_changed');
          // recoverUrl is a fixed address the adapter names (a bank home), not a link from a page, so it
          // is not claimed: each step may recover once.
          recovered = true;
          await this.perform(ctx, { type: 'navigate', url: back as string, label: `${ctx.adapter.displayName} home` }, r.state);
          continue;
        }
        case 'needs_user':
          if (next.kind === 'login') {
            if (goal.kind !== 'login') fail('session_lost');
            await this.handleLoginPage(ctx, r);
          } else {
            if (next.kind === 'otp' && goal.kind === 'login') await this.markAccepted(ctx);
            await this.handleCode(ctx, next.kind, r);
          }
          continue;
      }
    }
    return fail('layout_changed');
  }

  private async handleLoginPage(ctx: StepCtx, r: Read): Promise<void> {
    const { page, c } = r;
    // A wrong-CAPTCHA notice counts only once the bank showed it in answer to a submit: one already on
    // the form before anything was typed (a copy the page always holds) never re-sends the password.
    if (c.notice === 'wrong_captcha' && ctx.credentialsFilled.size === 0 && !ctx.typed && ctx.loginSubmits === 0) ctx.captchaNoticeAtStart = true;
    const wrongCaptcha = c.notice === 'wrong_captcha' && !ctx.captchaNoticeAtStart;
    if (ctx.mode === 'user_types' || ctx.handOver) {
      await this.waitOnPage(ctx, 'login', r.state, this.loginDeadline(ctx));
      return;
    }
    // The site's picture puzzle over its sign-in page (ICICI's reCAPTCHA): the page is the person's
    // until the puzzle is gone or the page changed, in the same login window. Nothing is typed or
    // tapped meanwhile, and a form still filled afterwards is never submitted again.
    if (ctx.mode === 'auto' && this.puzzleShows(ctx, r)) {
      await this.handOverPuzzle(ctx, r);
      return;
    }
    const form = ctx.adapter.loginForm(page, c);
    // Each saved field the form names, and the PIN when the page takes it on its own keypad.
    const keypad = keypadPassword(form);
    const present: Array<{ field: SecretField; password: boolean; label: string; selector: string | null; keys: readonly string[] | null }> = [
      ...fieldsOf(form).map((f) => ({ field: f.field, password: f.password, label: f.label, selector: form?.[f.key] as string, keys: null })),
      ...(keypad ? [{ field: 'password' as const, password: true, label: 'Type the PIN on the keypad', selector: null, keys: keypad }] : []),
    ];
    if (form && present.length > 0) ctx.sawLoginForm = true;
    if (!form || present.length === 0) {
      // Autofill or auto: a login page with nothing to fill or tap (a bank's "continue here"
      // or OTP-method page the adapter left to the person) waits for the person, in the same
      // login window, as user_types does.
      // Before any fill it is waited on too: a bank's hand-over page that then shows the app (a
      // session still open) ends as session_open below, never as a login.
      if (ctx.adapter.waitsOnLoginSteps === true) {
        // A page reached late in the login window (after a slow OTP) still gets a short grace.
        if (!ctx.graceUsed && this.clock.now() + LOGIN_STEP_GRACE_MS > this.loginDeadline(ctx)) {
          ctx.graceUsed = true;
          ctx.loginDeadline = this.clock.now() + LOGIN_STEP_GRACE_MS;
        }
        // Also ends when the bank draws the credential fields into this page after it loaded.
        const hasFields = (x: Read) => {
          const f = ctx.adapter.loginForm(x.page, x.c);
          if (fieldsOf(f).length > 0 || keypadPassword(f) !== null) return true;
          // Also when the site changed the page in place (a route change keeps the document, so the
          // page state reads the same) and the adapter now has a step of its own to take there.
          return this.adapterActs(ctx, x);
        };
        await this.waitOnPage(ctx, 'login', r.state, this.loginDeadline(ctx), hasFields);
        return;
      }
      // A sign-in route whose form is not drawn yet (Tata AIA's Next.js page reads as the sign-in
      // page by its address alone): the same bounded wait as for an unknown page, then the next round.
      if (await this.awaitLateLoginPage(ctx, r)) return;
      return fail('layout_changed');
    }

    // Each credential field is filled once per step. A login page whose fields were all filled already
    // means the bank refused them, unless it says the CAPTCHA in the form was wrong. Never
    // re-submitting refused credentials avoids lockouts. A page with a field not yet filled is the
    // next page of a login spread over pages (PNB: User ID, then password).
    if (present.every((k) => ctx.credentialsFilled.has(k.field))) {
      // The bank accepted this step's password already (its OTP or verification step showed) and
      // then showed its sign-in form again (the person cancelled, the OTP expired): not a refusal,
      // and the password is not filled again either.
      if (ctx.accepted) fail('otp_timeout');
      // After a picture puzzle the site may have taken the login or refused it, or the person closed
      // the puzzle: the app cannot tell which, and submits nothing again.
      if (ctx.puzzleSeen) fail('login_unconfirmed');
      // Filled but never submitted by the app (the page moved on by itself during a locked CAPTCHA ask,
      // afterFields): not the bank's refusal. Still blocks the next run, as the site may have counted it.
      if (ctx.loginSubmits === 0 && ctx.mode === 'auto' && form.captcha?.afterFields === true) fail('login_unconfirmed');
      if (!wrongCaptcha || !form.captcha) fail('login_rejected');
      if (ctx.mode === 'autofill') {
        // The user typed that CAPTCHA on the page; count it.
        ctx.captcha.attempts += 1;
        if (ctx.captcha.attempts >= this.captchaCap(ctx)) fail('captcha_wrong');
      }
    } else if (wrongCaptcha && !form.captcha) {
      fail('login_rejected');
    }

    // A bank that locks after a few refused tries: never submit the password once the tries the
    // app allows itself (limit - 1, counted across runs) are used. A CAPTCHA refused on the last
    // allowed try is the bank's refusal; otherwise the app stopped on its own.
    const withPassword = present.some((k) => k.password);
    if (credentialSent(ctx) && present.some((k) => ctx.credentialsFilled.has(k.field) || ctx.credentialTyped.has(k.field))) ctx.retypeAfterSend = true;
    const left = withPassword ? this.submitsLeft(ctx) : Infinity;
    if (left <= 0) fail(wrongCaptcha ? 'captcha_wrong' : 'login_blocked');
    // A bank that allows one Login tap per login (HDFC): a login page that would need another
    // tap ends the step before anything is filled on it, so no password waits there unsent.
    // layout_changed, not login_rejected: the bank did not refuse the login, the page needs
    // more taps than the adapter allows, so the login is not blocked as refused.
    const maxSubmits = ctx.adapter.maxLoginSubmits;
    if (ctx.mode === 'auto' && typeof maxSubmits === 'number' && Number.isInteger(maxSubmits) && maxSubmits >= 1 && ctx.loginSubmits >= maxSubmits) {
      fail('layout_changed');
    }

    let captchaValue: string | null = null;
    let onPageCaptcha = false;
    let state = r.state;
    // `typedFirst`: the user ID and password are already in, under the lock (afterFields): the
    // CAPTCHA is asked in the app only, never on the page the person cannot use meanwhile.
    const askCaptcha = async (at: Read, image: string | undefined, typedFirst = false): Promise<boolean> => {
      // Each CAPTCHA try in the login form submits the password again, so it is bounded by the submits left too.
      const cap = Number.isFinite(left) ? Math.min(this.captchaCap(ctx), ctx.captcha.attempts + left) : undefined;
      const captcha = form.captcha as NonNullable<LoginForm['captcha']>;
      const length = captcha.length;
      const onPage = !typedFirst && typeof length === 'number' && Number.isInteger(length) && length >= 1 && length <= 64 ? { input: captcha.input, length } : undefined;
      const got = await this.askCode(ctx, 'captcha', at, image, wrongCaptcha, cap, onPage);
      if (got === null) {
        ctx.mayHaveSent = true;
        if (typedFirst) {
          // The page moved on by itself with the app's user ID and password in (the person cannot reach
          // it while locked). The password was counted when it was typed; the fields are marked in, so
          // a form shown again is the bank's answer, never a page to fill and submit again.
          for (const k of present) ctx.credentialsFilled.add(k.field);
          return false;
        }
        // The user submitted the login page themselves: count it as a password submit.
        if (withPassword) ctx.personSentPassword = true;
        if (withPassword) await this.countPasswordSubmit(ctx);
        return false;
      }
      // null: the person typed the CAPTCHA on the bank page, so the app types only the password.
      captchaValue = got.value;
      onPageCaptcha = got.value === null;
      state = got.state;
      return true;
    };

    // A bank that draws a new CAPTCHA once the user ID is typed (Canara on a phone, kupraki
    // 2026-12-26): the user ID and password go in first, then the CAPTCHA is asked as the page shows
    // it, typed, and LOGIN tapped. Nothing is submitted before the CAPTCHA is in.
    const captchaAfter = !!form.captcha && ctx.mode === 'auto' && form.captcha.afterFields === true;
    if (form.captcha && ctx.mode === 'auto' && !captchaAfter && !(await askCaptcha(r, form.captcha.image))) return;
    // Counted once per page: the first password on it (a page with two takes both in one submit).
    const counted = present.find((k) => k.password)?.field;
    const fields: Array<{ selector: string | null; keys: readonly string[] | null; value: string | SecretRef; label: string; field: SecretField | 'captcha' }> = present.map((k) => ({
      selector: k.selector,
      keys: k.keys,
      value: secretRef(ctx.login.id, k.field),
      label: k.label,
      field: k.field,
    }));
    const captchaField = () => ({ selector: (form.captcha as NonNullable<LoginForm['captcha']>).input, keys: null, value: captchaValue as string, label: 'Fill CAPTCHA', field: 'captcha' as const });
    if (form.captcha && captchaValue !== null) fields.push(captchaField());
    // A bank that answers Login in the same document (HDFC draws its OTP step over the sign-in
    // form): the view stays 'login', so the wait also ends once the adapter no longer reads the
    // page as a form to fill. Only for an adapter that waits on such a page (waitsOnLoginSteps):
    // for any other a login page with nothing to fill is layout_changed, so its wait stays as it was.
    // It also ends once the form names other fields than the ones just filled (Groww's NEXT draws
    // its password step in place of the email step): the site answered, and the next round looks
    // at that page (it fills a step with a field not yet filled, and refuses one it already filled).
    const asked = JSON.stringify(fieldsOf(form).map((f) => f.key));
    const formGone =
      ctx.adapter.waitsOnLoginSteps === true
        ? (x: Read) => {
            const now = ctx.adapter.loginForm(x.page, x.c);
            return now === null || JSON.stringify(fieldsOf(now).map((f) => f.key)) !== asked;
          }
        : undefined;
    // In auto the site may answer Login with its picture puzzle on the same page: that is its answer,
    // so the wait (and the page lock) ends at once and the page goes to the person.
    const loginAnswered = ctx.mode === 'auto' && typeof ctx.adapter.puzzleShows === 'function' ? (x: Read) => formGone?.(x) === true || this.puzzleShows(ctx, x) : formGone;
    // Locked from the first value the app types until the bank answered the submit (autofill: until
    // the last field is in, since the person taps the bank's button there). With afterFields the one
    // lock also spans the CAPTCHA ask, so nothing the person does reaches the typed fields.
    const typeFields = async (list: typeof fields): Promise<boolean> => {
      for (const { selector, keys, value, label, field } of list) {
        // A password the page draws only after the first step of its sign-in: wait for that step.
        if (field === 'password' && selector !== null && form.passwordStep && !(await this.awaitPasswordStep(ctx, form.passwordStep, state))) return false;
        const opts = field === counted ? { countPassword: true, shown: field === 'password' ? form.passwordStep?.shown : undefined } : {};
        const countedBefore = this.attemptsOf(ctx)?.ledger.refusedSubmits;
        const ok = keys !== null ? await this.typeKeysOnSamePage(ctx, state, keys, value, label, opts) : await this.fillOnSamePage(ctx, state, selector as string, value, label, opts);
        if (ok && (field === 'password' || field === 'login_password' || field === 'date_of_birth')) ctx.credentialTyped.add(field);
        if (!ok) {
          // The page changed under us; the next round looks at it again. With the CAPTCHA typed on the
          // bank page, the page was the person's to use, so the change may be their own submit with a
          // password they typed there: count it, as askCode's caller does when the page moves on.
          // (Not when fillOnSamePage already counted this try before the host refused it.)
          if (field === counted && onPageCaptcha && this.attemptsOf(ctx)?.ledger.refusedSubmits === countedBefore) await this.countPasswordSubmit(ctx);
          if (credentialIn(ctx)) ctx.mayHaveSent = true;
          return false;
        }
      }
      return true;
    };
    const finish = async (toType: typeof fields): Promise<boolean> => {
      if (!(await typeFields(toType))) return false;
      // Marked only once every field of this page is in, as before: a page that changed mid-fill is filled again.
      for (const k of present) ctx.credentialsFilled.add(k.field);
      if (ctx.mode === 'autofill') return true;
      await this.submitOnce(
        ctx,
        state,
        form.submit,
        'Submit login',
        () => {
          ctx.loginSubmits += 1;
        },
        loginAnswered,
      );
      return true;
    };
    const filled = captchaAfter
      ? await this.withPageLock(ctx, async () => {
          const image = (form.captcha as NonNullable<LoginForm['captcha']>).image;
          const before = pictureOf(r.page.doc, image);
          if (!(await typeFields(fields))) return false;
          const at = await this.awaitNewPicture(ctx, r.state, image, before);
          // The page must still be this sign-in form, with its CAPTCHA, to ask it here.
          const now = at ? ctx.adapter.loginForm(at.page, at.c) : null;
          if (!at) {
            // As when the page moves on during the ask: the fields count as in, never typed again.
            if (credentialIn(ctx)) ctx.mayHaveSent = true;
            for (const k of present) ctx.credentialsFilled.add(k.field);
            return false;
          }
          // The same page, but its form no longer names a CAPTCHA: not a page the app knows how to finish.
          if (!now?.captcha) return fail('layout_changed');
          state = at.state;
          if (!(await askCaptcha(at, now.captcha.image, true)) || captchaValue === null) return false;
          // In already: a page that changes before the CAPTCHA fill never gets them typed again.
          for (const k of present) ctx.credentialsFilled.add(k.field);
          return finish([captchaField()]);
        })
      : await this.withPageLock(ctx, () => finish(fields));
    if (filled && ctx.mode === 'autofill') await this.waitOnPage(ctx, 'login', state, this.loginDeadline(ctx), formGone, 'tap_login');
  }

  /** The adapter says its site's picture puzzle shows on this page. Any error in it is a no. */
  private puzzleShows(ctx: StepCtx, x: Read): boolean {
    try {
      return ctx.adapter.puzzleShows?.(x.page) === true;
    } catch {
      return false;
    }
  }

  /**
   * Auto: the site drew its picture puzzle (puzzleShows). The person solves it on the page; the app
   * says so, types and taps nothing, and waits in the login window until the puzzle is gone or the
   * page changed. With the same page left and no puzzle, the site is answering the solved puzzle
   * (it sends the login by itself): waited on once more, bounded as any submit, before the next
   * round judges the page. A puzzle never solved ends the step with the login window (login_timeout,
   * recorded as login_unconfirmed once a password went in).
   */
  private async handOverPuzzle(ctx: StepCtx, r: Read): Promise<void> {
    // Only a puzzle that answered the app's Login tap stands between a sent login and the site's
    // answer. One drawn before anything was sent changes nothing about how a later page is judged.
    const afterSubmit = ctx.loginSubmits > 0;
    if (afterSubmit) ctx.puzzleSeen = true;
    this.act(ctx, 'Wait for the picture puzzle');
    await this.waitOnPage(ctx, 'login', r.state, this.loginDeadline(ctx), (x) => !this.puzzleShows(ctx, x), 'solve_puzzle');
    // Said at once, so the live line never repeats the puzzle once it is gone.
    this.act(ctx, afterSubmit ? 'Wait for the site to answer' : 'Back to the login form');
    if (!afterSubmit) return;
    await this.settle(ctx);
    const now = await this.read(ctx);
    if (SAME(now.state, r.state) && !this.puzzleShows(ctx, now)) await this.awaitResponse(ctx, now.state, (x) => this.puzzleShows(ctx, x));
  }

  /**
   * The adapter would now tap, load or finish on this login page, or has a code step the app asks
   * itself (an OTP or CAPTCHA drawn in place), rather than leave the page to the person.
   */
  private adapterActs(ctx: StepCtx, x: Read): boolean {
    const tapped = ctx.tapped.get(docKey(x.state));
    const d = ctx.adapter.next({ kind: 'login', mode: ctx.mode, tapped: tapped ? [...tapped] : [] }, x.page, x.c);
    return d.type === 'click' || d.type === 'navigate' || d.type === 'ready' || (d.type === 'needs_user' && d.kind !== 'login');
  }

  /**
   * A sign-in whose password shows only after its first step (LoginForm.passwordStep): waits,
   * bounded, until the step shows on the page, then for its opening animation. Returns false when
   * the page moved on meanwhile (the next round looks at it). A step that never opens on the
   * unchanged page ends the login step as layout_changed before the password is counted or typed.
   */
  private async awaitPasswordStep(ctx: StepCtx, step: NonNullable<LoginForm['passwordStep']>, expect: PageState): Promise<boolean> {
    if (typeof step.shown !== 'string' || step.shown === '') fail('layout_changed');
    this.act(ctx, 'Wait for the password field');
    const open = await this.waitTraced(ctx, { kind: 'selector', selector: step.shown }, Math.min(PASSWORD_STEP_WAIT_MS, this.opts.userWaitMs), ctx.run.signal);
    if (!open) {
      await this.settle(ctx);
      if (!SAME((await this.read(ctx)).state, expect)) return false;
      fail('layout_changed');
    }
    const settle = typeof step.settleMs === 'number' && Number.isFinite(step.settleMs) ? Math.min(Math.max(0, step.settleMs), MAX_PASSWORD_STEP_SETTLE_MS) : 0;
    if (settle > 0) await this.clock.sleep(settle, ctx.run.signal);
    return true;
  }

  /** CAPTCHA tries per window: the engine's cap, lowered by the adapter when its bank needs fewer. */
  private captchaCap(ctx: StepCtx): number {
    const own = ctx.adapter.maxCaptchaAttempts;
    return typeof own === 'number' && Number.isInteger(own) && own >= 1 ? Math.min(own, this.opts.maxCaptchaAttempts) : this.opts.maxCaptchaAttempts;
  }

  private loginDeadline(ctx: StepCtx): number {
    return (ctx.loginDeadline ??= this.clock.now() + this.opts.userWaitMs);
  }

  /** OTP or CAPTCHA on its own page. */
  private async handleCode(ctx: StepCtx, kind: 'otp' | 'captcha', r: Read): Promise<void> {
    const { page, c } = r;
    const state = kind === 'otp' ? ctx.otp : ctx.captcha;
    if (ctx.mode === 'user_types' || ctx.handOver) {
      const deadline = (state.deadline ??= this.clock.now() + this.opts.userWaitMs);
      await this.waitOnPage(ctx, kind, r.state, deadline);
      return;
    }
    const captcha = kind === 'captcha' ? ctx.adapter.captchaForm(page, c) : null;
    const form = kind === 'otp' ? ctx.adapter.otpForm(page, c) : captcha;
    if (!form) return fail('layout_changed');
    // A code in one-character boxes, or on the page's own keypad: a declaration the engine cannot
    // type (no boxes, too many, an empty selector, a keypad without ten distinct keys) stops the step.
    const boxes = form.boxes !== undefined ? form.boxes : null;
    if (boxes !== null && !(Array.isArray(boxes) && boxes.length >= 2 && boxes.length <= MAX_CODE_BOXES && boxes.every((b) => typeof b === 'string' && b !== ''))) return fail('layout_changed');
    const keys = form.keys !== undefined ? form.keys : null;
    if (keys !== null && (!keypadOk(keys) || boxes !== null)) return fail('layout_changed');
    // An answer the page cannot take (a 5-digit OTP for six boxes, a letter for a keypad) is asked again.
    const fits = boxes !== null ? (v: string) => [...v].length === boxes.length : keys !== null ? (v: string) => /^[0-9]{1,12}$/.test(v) : undefined;
    // A code typed inside a dialog: that dialog let through, never none (a bad list stops the step).
    const own = form.blockers;
    if (own !== undefined && !(Array.isArray(own) && own.length > 0 && own.every((b) => typeof b === 'string' && b !== ''))) return fail('layout_changed');
    const blockers = own ?? ctx.adapter.blockers;
    const wrong = kind === 'otp' ? c.notice === 'wrong_otp' : c.notice === 'wrong_captcha';
    const resend = kind === 'otp' && typeof (form as CodeForm).resend === 'string' ? (form as CodeForm).resend : undefined;
    const got = await this.askCode(ctx, kind, r, captcha?.image, wrong, undefined, undefined, fits, resend);
    // A code on its own page is always asked in the app (no on-page fallback is offered here).
    if (got === null || got.value === null) return;

    const value = got.value;
    const fillLabel = kind === 'otp' ? 'Fill OTP' : 'Fill CAPTCHA';
    const ok = await this.withPageLock(ctx, async () => {
      if (boxes !== null) {
        const chars = [...value];
        for (let i = 0; i < boxes.length; i++) {
          if (!(await this.fillOnSamePage(ctx, got.state, boxes[i], chars[i], fillLabel, { blockers }))) return false;
        }
      } else if (keys !== null) {
        if (!(await this.typeKeysOnSamePage(ctx, got.state, keys, value, 'Type the code on the keypad', { blockers }))) return false;
      } else if (!(await this.fillOnSamePage(ctx, got.state, form.input, value, fillLabel, { blockers }))) return false;
      if (ctx.mode !== 'autofill') await this.submitOnce(ctx, got.state, form.submit, kind === 'otp' ? 'Submit OTP' : 'Submit CAPTCHA', undefined, undefined, blockers);
      return true;
    });
    if (ok && ctx.mode === 'autofill') await this.waitOnPage(ctx, kind, got.state, state.deadline ?? this.clock.now() + this.opts.userWaitMs);
  }

  /**
   * Gets an OTP or CAPTCHA value from the user, with the page state it applies
   * to, or null when the user submitted on the bank page instead (that counts as
   * a submission). OTP: one submission; seeing the OTP page again after any
   * submission, or a wrong-OTP notice, fails at once (otp_wrong). CAPTCHA: up
   * to maxCaptchaAttempts submissions in one 5-minute window, which opens at
   * the first prompt and is shared by every try.
   */
  private async askCode(
    ctx: StepCtx,
    kind: 'otp' | 'captcha',
    r: Read,
    imageSelector: string | undefined,
    wrongNotice: boolean,
    /** A lower CAPTCHA cap for this ask (a login form whose every try submits the password). */
    captchaMax?: number,
    /**
     * A CAPTCHA in a login form whose length is known: when its picture cannot be copied into the
     * app, the person types it on the bank page instead (value null in the result).
     */
    onPage?: { input: string; length: number },
    /** An answer the page can take (the length its boxes hold); any other is asked again. */
    fits?: (value: string) => boolean,
    /** OTP only: the page's control that sends a new code (CodeForm.resend). */
    resend?: string,
  ): Promise<{ value: string | null; state: PageState } | null> {
    const state = kind === 'otp' ? ctx.otp : ctx.captcha;
    const max = kind === 'otp' ? 1 : Math.min(this.captchaCap(ctx), captchaMax ?? Infinity);
    if (kind === 'otp' && (wrongNotice || state.attempts > 0)) fail('otp_wrong');
    if (kind === 'captcha' && state.attempts >= max) fail('captcha_wrong');
    const deadline = (state.deadline ??= this.clock.now() + this.opts.userWaitMs);
    const timeoutCode: ErrorCode = kind === 'otp' ? 'otp_timeout' : 'captcha_timeout';
    // The CAPTCHA picture the person is shown (its address in the page, compared in memory only, never
    // logged). A site that replaces it while the person answers (Canara) would refuse the old answer.
    let shown = kind === 'captcha' && imageSelector ? pictureOf(r.page.doc, imageSelector) : null;
    let pictureChanges = 0;
    // The next ask follows a replaced picture: the prompt says the last answer was not sent.
    let pictureChanged = false;
    // The next ask follows a new code the app asked for: the prompt says so.
    let resent = false;

    for (let ask = 0; ; ask++) {
      if (this.clock.now() >= deadline) fail(timeoutCode);
      if (ask > 0) {
        // A blank or repeated answer: pause before asking again so a stuck autofill source cannot spin.
        await this.clock.sleep(Math.min(this.opts.pollMs, Math.max(0, deadline - this.clock.now())), ctx.run.signal);
        if (this.clock.now() >= deadline) fail(timeoutCode);
      }
      let image: PromptRequest['image'];
      if (imageSelector) {
        try {
          image = await this.host.captureRect(imageSelector, ctx.run.signal);
        } catch (e) {
          if (isAbortError(e) || ctx.run.signal.aborted) throw e;
          // The picture could not be copied (missing, not drawn, not a PNG, the copy failed). Nothing
          // was typed. With a known length the person types the CAPTCHA on the bank page; else stop.
          if (kind !== 'captcha' || !onPage) return fail('layout_changed');
          return this.captchaOnPage(ctx, r, onPage, state, max, deadline);
        }
      }
      const req: PromptRequest = {
        runId: ctx.run.run.id,
        stepId: ctx.step.id,
        loginId: ctx.login.id,
        kind,
        attempt: state.attempts + 1,
        maxAttempts: max,
        deadline,
        image,
      };
      // A resend control the person cannot reach: offered while it shows, up to the bound.
      if (kind === 'otp' && typeof resend === 'string' && resend !== '' && ctx.otp.resends < MAX_CODE_RESENDS && resendShown(r.page.doc, resend)) req.canResend = true;
      await this.needsUser(ctx, kind, true, req.attempt, max, deadline, image, undefined, undefined, pictureChanged, req.canResend, resent);
      pictureChanged = false;
      resent = false;
      let result: WaitOutcome;
      try {
        result = await this.raceUser(ctx, req, r.state);
      } catch (e) {
        this.cleared(ctx, 'cancelled'); // close the prompt in the UI whatever went wrong
        throw e;
      }
      switch (result.outcome) {
        case 'timeout':
          this.cleared(ctx, 'timeout');
          return fail(timeoutCode);
        case 'skipped':
          this.cleared(ctx, 'skipped');
          return fail('user_skipped');
        case 'resend': {
          // Not a try: the page's own control asks the bank for a new code, then the same window asks again.
          await this.setStatus(ctx.run, ctx.step, { status: 'running' });
          // The page may have changed since it was read (a countdown in place of the control): tap only
          // the control the adapter still names on this same code step, as it was offered.
          const at = await this.read(ctx);
          // Another page or document, or a new notice (a wrong code): the caller judges it.
          if (at.c.view !== r.c.view || !SAME(at.state, r.state) || !ctx.adapter.otpForm(at.page, at.c)) {
            this.cleared(ctx, 'page_moved_on');
            return null;
          }
          const still = ctx.adapter.otpForm(at.page, at.c)?.resend === resend && resendShown(at.page.doc, resend as string);
          if (still) {
            ctx.otp.resends += 1;
            this.act(ctx, 'Send a new code');
            try {
              await this.host.click(resend as string, this.guard(ctx, at.state), ctx.run.signal);
              resent = true;
            } catch (e) {
              // A page that changed or a control gone: nothing was tapped; the page is read again below.
              if (!(e instanceof PageChangedError) && !(e instanceof TargetRefusedError)) throw e;
            }
            await this.settle(ctx);
          }
          const now = still ? await this.read(ctx) : at;
          // The page went elsewhere (not the code step any more): the caller's next round looks at it.
          if (now.c.view !== r.c.view || !ctx.adapter.otpForm(now.page, now.c)) {
            this.cleared(ctx, 'page_moved_on');
            return null;
          }
          // The control is offered again only while the adapter still names it on the new page.
          const next = ctx.adapter.otpForm(now.page, now.c)?.resend;
          resend = typeof next === 'string' && next === resend ? next : undefined;
          r = now;
          continue;
        }
        case 'page_moved_on': {
          this.cleared(ctx, 'page_moved_on');
          await this.setStatus(ctx.run, ctx.step, { status: 'running' });
          await this.settle(ctx);
          const now = await this.read(ctx);
          // The user asked the bank for a new code on the page: not a submission, ask again in the same window.
          if (now.c.view === r.c.view && now.c.notice === 'code_resent') {
            r = now;
            imageSelector = kind === 'captcha' ? (ctx.adapter.captchaForm(now.page, now.c)?.image ?? imageSelector) : undefined;
            // The person asked for the new picture: it is the one compared from now on.
            shown = kind === 'captcha' && imageSelector ? pictureOf(now.page.doc, imageSelector) : null;
            continue;
          }
          state.attempts += 1; // The user submitted on the bank page
          return null;
        }
        case 'answered': {
          const value = result.value.trim();
          // The same value as the last submit, an empty one, or one with a line break is never submitted.
          if (!value || value === state.lastValue || /[\r\n]/.test(value) || (fits && !fits(value))) continue;
          this.cleared(ctx, 'answered');
          await this.setStatus(ctx.run, ctx.step, { status: 'running' });
          // Let any navigation the user started on the page finish, then make sure it is still the same page.
          await this.settle(ctx);
          const now = await this.read(ctx);
          if (!SAME(now.state, r.state)) {
            state.attempts += 1;
            return null;
          }
          // The site replaced the picture while the person answered: nothing is typed or submitted, and
          // the new picture is asked (not a try). A picture that keeps changing stops the login.
          if (shown !== null && imageSelector && pictureOf(now.page.doc, imageSelector) !== shown) {
            if (++pictureChanges > MAX_CAPTCHA_PICTURE_CHANGES) return fail('captcha_changed');
            this.act(ctx, 'The CAPTCHA changed, ask it again');
            r = now;
            shown = pictureOf(now.page.doc, imageSelector);
            pictureChanged = true;
            continue;
          }
          state.attempts += 1;
          state.lastValue = value;
          return { value, state: now.state };
        }
      }
    }
  }

  /**
   * The CAPTCHA in a login form, typed by the person on the bank page because its picture could
   * not be copied into the app. The UI shows "The CAPTCHA goes on the bank page" and hands the page
   * to the person. Nothing is typed by the app until the field holds `length` characters (the host
   * reads only whether it does, never the value); then the same page is returned and the caller
   * types the password and taps Log In. The page changing first (the person submitted, or asked
   * for a new CAPTCHA) counts as a submission (null), as in askCode. Shares askCode's window.
   */
  private async captchaOnPage(
    ctx: StepCtx,
    r: Read,
    onPage: { input: string; length: number },
    state: CodeState,
    max: number,
    deadline: number,
  ): Promise<{ value: null; state: PageState } | null> {
    // The person must not tap Log In here: the password is not in yet, and each submit counts.
    await this.needsUser(ctx, 'captcha', false, state.attempts + 1, max, deadline, undefined, true);
    // A field already full when asked (a CAPTCHA the page kept from the last try) is not taken:
    // it is accepted only after it was seen not full, so a new CAPTCHA was typed after this ask.
    let seenNotFull = false;
    for (;;) {
      const left = deadline - this.clock.now();
      if (left <= 0) {
        this.cleared(ctx, 'timeout');
        fail('captcha_timeout');
      }
      // null: the wait could not run, so the field was not observed either way.
      let filled: boolean | null;
      try {
        filled = await this.host.waitFor({ kind: 'filled', selector: onPage.input, minLength: onPage.length }, Math.min(this.opts.pollMs, left), ctx.run.signal);
      } catch (e) {
        if (isAbortError(e) || ctx.run.signal.aborted) {
          this.cleared(ctx, 'cancelled');
          throw e;
        }
        // A wait that could not run (the field selector refused, the window closed): look at the page.
        filled = null;
        if (e instanceof TargetRefusedError) {
          this.cleared(ctx, 'cancelled');
          fail('layout_changed');
        }
        await this.clock.sleep(Math.min(this.opts.pollMs, Math.max(0, deadline - this.clock.now())), ctx.run.signal);
      }
      let now: Read;
      try {
        now = await this.read(ctx, ctx.run.signal, false);
      } catch (e) {
        if (isAbortError(e) || ctx.run.signal.aborted) {
          this.cleared(ctx, 'cancelled');
          throw e;
        }
        if (e instanceof StepFailure) {
          // A page the engine cannot use: the main loop reads it again and decides.
          this.cleared(ctx, 'page_moved_on');
          state.attempts += 1;
          return null;
        }
        // Transient host error: pause, then keep waiting.
        await this.clock.sleep(Math.min(this.opts.pollMs, Math.max(0, deadline - this.clock.now())), ctx.run.signal);
        continue;
      }
      if (!SAME(now.state, r.state)) {
        this.cleared(ctx, 'page_moved_on');
        await this.setStatus(ctx.run, ctx.step, { status: 'running' });
        state.attempts += 1; // The person submitted on the bank page
        return null;
      }
      if (filled === false) seenNotFull = true;
      else if (filled === true && seenNotFull) {
        this.cleared(ctx, 'answered');
        await this.setStatus(ctx.run, ctx.step, { status: 'running' });
        state.attempts += 1;
        return { value: null, state: now.state };
      } else if (filled === true) {
        // Full, but not yet seen empty: the wait answers at once, so pause before looking again.
        await this.clock.sleep(Math.min(this.opts.pollMs, Math.max(0, deadline - this.clock.now())), ctx.run.signal);
      }
    }
  }

  /**
   * Races the in-app prompt (typed or SMS autofill), the page changing (the user
   * answered on the bank page), the deadline, and a run cancel.
   */
  private async raceUser(ctx: StepCtx, req: PromptRequest, start: PageState): Promise<WaitOutcome> {
    const ac = new AbortController();
    const runSignal = ctx.run.signal;
    const onRunAbort = () => ac.abort();
    let onCancel: (() => void) | null = null;
    if (runSignal.aborted) throw abortError();
    runSignal.addEventListener('abort', onRunAbort, { once: true });
    const quiet = <T>(p: Promise<T>): Promise<T> =>
      p.catch((e) => {
        if (ac.signal.aborted) return new Promise<T>(() => undefined);
        throw e;
      });
    try {
      const answer = quiet(
        this.prompter.request(req, ac.signal).then(
          (value): WaitOutcome => ({ outcome: 'answered', value: String(value) }),
          (e): WaitOutcome => {
            if (ac.signal.aborted) throw e;
            // Only a prompt that offered it can ask for a new code; anything else is a skip.
            if (req.canResend === true && e instanceof Error && e.name === 'ResendRequested') return { outcome: 'resend' };
            return { outcome: 'skipped' };
          },
        ),
      );
      const moved = quiet(this.pollUntilPageChanges(ctx, start, ac.signal).then((): WaitOutcome => ({ outcome: 'page_moved_on' })));
      const timeout = quiet(
        this.clock.sleep(Math.max(0, req.deadline - this.clock.now()), ac.signal).then((): WaitOutcome => ({ outcome: 'timeout' })),
      );
      const cancelled = new Promise<never>((_, reject) => {
        onCancel = () => reject(abortError());
        runSignal.addEventListener('abort', onCancel, { once: true });
      });
      cancelled.catch(() => undefined);
      return await Promise.race([answer, moved, timeout, cancelled]);
    } finally {
      runSignal.removeEventListener('abort', onRunAbort);
      if (onCancel) runSignal.removeEventListener('abort', onCancel);
      ac.abort();
    }
  }

  /** Resolves once the page is no longer `start`: a new document, another view, or a new notice. */
  private async pollUntilPageChanges(ctx: StepCtx, start: PageState, signal: AbortSignal): Promise<void> {
    for (;;) {
      await this.clock.sleep(this.opts.pollMs, signal);
      try {
        const now = await this.read(ctx, signal, false);
        if (!SAME(now.state, start)) return;
      } catch (e) {
        if (signal.aborted) throw e;
        if (e instanceof StepFailure) return; // let the main loop see the new page and decide
        // transient host error: keep polling
      }
    }
  }

  /**
   * Waits for the user to act on the bank page (user_types and autofill). It
   * ends when the page is no longer `start`. Before login in user_types only
   * the native URL and load id are read, so nothing is injected.
   */
  private async waitOnPage(ctx: StepCtx, kind: NeedsUserKind, start: PageState, deadline: number, until?: (r: Read) => boolean, help?: LoginHelp): Promise<void> {
    // Outside user_types the app fills the login itself, so a login page it waits on is a step of
    // the bank's own (an OTP choice, a "continue here"), not a login for the person to type.
    const loginHelp = kind === 'login' && ctx.mode !== 'user_types' ? (help ?? (ctx.handOver ? 'handover_finish' : 'finish')) : undefined;
    await this.needsUser(ctx, kind, false, 1, 1, deadline, undefined, undefined, loginHelp);
    const startUrl = await this.focusedUrl(ctx);
    const urlOnly = (ctx.mode === 'user_types' || ctx.handOver) && (!startUrl || ctx.adapter.urlState(startUrl) !== 'post_login');
    for (;;) {
      const left = deadline - this.clock.now();
      if (left <= 0) {
        this.cleared(ctx, 'timeout');
        fail(kind === 'otp' ? 'otp_timeout' : kind === 'captcha' ? 'captcha_timeout' : 'login_timeout');
      }
      await this.clock.sleep(Math.min(this.opts.pollMs, left), ctx.run.signal);
      if (urlOnly) {
        const url = await this.focusedUrl(ctx);
        const st = url && this.isAllowedUrl(ctx.adapter, url) ? ctx.adapter.urlState(url) : 'unknown';
        if (st === 'security_prompt') {
          this.cleared(ctx, 'page_moved_on');
          fail('security_prompt');
        }
        if (st === 'post_login') break;
      } else {
        try {
          const now = await this.read(ctx, ctx.run.signal, false);
          if (!SAME(now.state, start) || until?.(now)) break;
        } catch (e) {
          if (e instanceof StepFailure) break;
          if (ctx.run.signal.aborted) throw e;
        }
      }
    }
    this.cleared(ctx, 'page_moved_on');
    await this.setStatus(ctx.run, ctx.step, { status: 'running' });
  }

  /**
   * Types into one field, but only on the page the engine decided on: it lets
   * any navigation settle, re-reads, requires the same document, view and
   * notice, and passes a guard so the host refuses if the page changes before
   * it types (a redirect cannot receive a credential). Returns false, without
   * typing, when the page changed (the accidental-Enter case).
   *
   * `countPassword`: the field is the password of a bank with an attempt-lock limit. The submit
   * is counted after the page passed every check here and before the host is asked, and taken
   * back when the host refused before typing. `shown`: the password step's selector
   * (LoginForm.passwordStep), which must match on the page it types into.
   */
  private async fillOnSamePage(
    ctx: StepCtx,
    expect: PageState,
    selector: string,
    value: string | SecretRef,
    label: string,
    opts: { countPassword?: boolean; shown?: string; fits?: (now: Read) => boolean; blockers?: readonly string[] } = {},
  ): Promise<boolean> {
    await this.settle(ctx);
    const now = await this.read(ctx);
    if (!SAME(now.state, expect)) return false;
    // The caller's own check of the page about to be typed on (a hand-over fill): treated as a change.
    if (opts.fits && !opts.fits(now)) return false;
    const el = now.page.doc.querySelector(selector);
    if (!el || !isTargetActionable(el)) fail('layout_changed');
    if (opts.shown !== undefined && !now.page.doc.querySelector(opts.shown)) fail('layout_changed');
    // Counted before the password is typed: once it is in the page any tap or Enter submits it.
    const wasCounted = ctx.passwordCounted;
    if (opts.countPassword) await this.countPasswordSubmit(ctx);
    this.act(ctx, label);
    try {
      ctx.typed = true;
      await this.host.fill(selector, value, this.guard(ctx, now.state, opts.blockers), ctx.run.signal);
    } catch (e) {
      // Refused before anything was typed: the vault could not give the password (locked, or the
      // row unreadable), the bank page was not on screen, or the field is missing or not drawn. No
      // password reached the page, so the count is taken back. Any other failure keeps it: a lost
      // bridge or an abort while the host typed, and PageChangedError too, since native also
      // reports a script result lost to a navigation that way, which can come after the typing.
      if (opts.countPassword && (e instanceof SecretUnavailableError || e instanceof NotOnScreenError || e instanceof TargetRefusedError || e instanceof PageLockError)) {
        await this.uncountPasswordSubmit(ctx, wasCounted);
      }
      if (!(e instanceof PageChangedError)) throw e;
      // The host refused on a page that did not change: a blocker showed. Stop rather than
      // resolve and offer the secret again and again. Presence is enough here, on purpose: the
      // host already judged on the real layout that a blocker shows (SAME covers the document and
      // any navigation, so nothing else refuses on an unchanged page), and the markup cannot
      // overrule it without retrying, and counting a password submit, under a showing prompt.
      const after = await this.read(ctx);
      if (SAME(after.state, now.state) && (opts.blockers ?? ctx.adapter.blockers).some((b) => after.page.doc.querySelector(b))) fail('layout_changed');
      return false;
    }
    return true;
  }

  /**
   * Types `value` on the page's own number keypad (keys[d] is digit d's key), on the page the engine
   * decided on, as fillOnSamePage types into a field: the same document, view and notice, every key
   * there once and actionable, and a guard so the host refuses on a changed page. The host maps the
   * value to keys itself (a SecretRef is resolved only there), so the engine never sees a digit.
   * Returns false, typing nothing, when the page changed. `countPassword` as in fillOnSamePage.
   */
  private async typeKeysOnSamePage(
    ctx: StepCtx,
    expect: PageState,
    keys: readonly string[],
    value: string | SecretRef,
    label: string,
    opts: { countPassword?: boolean; blockers?: readonly string[] } = {},
  ): Promise<boolean> {
    await this.settle(ctx);
    const now = await this.read(ctx);
    if (!SAME(now.state, expect)) return false;
    for (const k of keys) {
      let all: NodeListOf<Element>;
      try {
        all = now.page.doc.querySelectorAll(k);
      } catch {
        return fail('layout_changed');
      }
      if (all.length !== 1 || !isTargetActionable(all[0])) fail('layout_changed');
    }
    const wasCounted = ctx.passwordCounted;
    if (opts.countPassword) await this.countPasswordSubmit(ctx);
    this.act(ctx, label);
    try {
      ctx.typed = true;
      await this.host.typeKeys(keys, value, this.guard(ctx, now.state, opts.blockers), ctx.run.signal);
    } catch (e) {
      // Refused before any key was tapped: no digit reached the page, so the count is taken back.
      if (opts.countPassword && (e instanceof SecretUnavailableError || e instanceof NotOnScreenError || e instanceof TargetRefusedError || e instanceof PageLockError)) {
        await this.uncountPasswordSubmit(ctx, wasCounted);
      }
      if (!(e instanceof PageChangedError)) throw e;
      return false;
    }
    return true;
  }

  /**
   * Clicks submit only if the same page is still showing and the button is showing and enabled.
   * `beforeClick` runs right before the host is asked to click (a click the host then refuses is
   * still counted: counting errs toward fewer taps).
   */
  private async submitOnce(
    ctx: StepCtx,
    expect: PageState,
    submit: string,
    label: string,
    beforeClick?: () => void,
    answered?: (r: Read) => boolean,
    blockers?: readonly string[],
  ): Promise<void> {
    await this.settle(ctx);
    const now = await this.read(ctx);
    if (!SAME(now.state, expect)) {
      // The user already submitted on the page (or the site's own script did).
      if (credentialIn(ctx)) ctx.mayHaveSent = true;
      return;
    }
    const btn = now.page.doc.querySelector(submit);
    if (!btn || !isTargetActionable(btn)) fail('layout_changed');
    this.act(ctx, label);
    if (credentialIn(ctx)) ctx.mayHaveSent = true;
    beforeClick?.();
    try {
      await this.host.click(submit, this.guard(ctx, now.state, blockers), ctx.run.signal);
    } catch (e) {
      if (e instanceof PageChangedError) return;
      throw e;
    }
    await this.settle(ctx);
    await this.awaitResponse(ctx, now.state, answered);
  }

  /**
   * After the fields before a CAPTCHA are typed (LoginForm.captcha.afterFields): the page, once its
   * CAPTCHA picture is new and the same on two looks, or as it is after CAPTCHA_REDRAW_MS if it never
   * changed. Null when the page is no longer the one typed into.
   */
  private async awaitNewPicture(ctx: StepCtx, before: PageState, image: string, oldSrc: string | null): Promise<Read | null> {
    const end = this.clock.now() + CAPTCHA_REDRAW_MS;
    let last: string | null | undefined;
    for (;;) {
      const now = await this.read(ctx, ctx.run.signal, false);
      if (!SAME(now.state, before)) return null;
      const src = pictureOf(now.page.doc, image);
      if (src !== null && src !== oldSrc && src === last) return now;
      last = src;
      const left = end - this.clock.now();
      if (left <= 0) return now;
      await this.clock.sleep(Math.min(CAPTCHA_REDRAW_POLL_MS, left), ctx.run.signal);
    }
  }

  /**
   * A bank that checks a submit by XHR keeps the same page for a while. Wait
   * (bounded) for the page to change before judging the submit, so a slow
   * check is not taken for a refusal. `answered`: the page shows the bank's
   * answer although the document and view are the same.
   */
  private async awaitResponse(ctx: StepCtx, before: PageState, answered?: (r: Read) => boolean): Promise<void> {
    const end = this.clock.now() + this.opts.submitResponseMs;
    // A notice the page takes away on its own (Canara's error line, gone the moment LOGIN is tapped:
    // emulator run of 2026-12-26) is not the bank's answer: the same page with nothing else changed.
    // Waited on; the notice back after that is an answer.
    let cleared = false;
    for (;;) {
      try {
        const now = await this.read(ctx, ctx.run.signal, false);
        if (answered?.(now)) return;
        const clearedNow =
          before.notice !== undefined && now.state.notice === undefined && now.state.loadId === before.loadId && now.state.navSeq === before.navSeq && now.state.view === before.view;
        if (clearedNow) cleared = true;
        else if (!SAME(now.state, before) || cleared) return;
      } catch (e) {
        if (e instanceof StepFailure) return;
        throw e;
      }
      const left = end - this.clock.now();
      if (left <= 0) return;
      await this.clock.sleep(Math.min(this.opts.pollMs, left), ctx.run.signal);
    }
  }

  /**
   * After this step submitted the login or a code, a page the adapter does not know (a single-page
   * app drawing its next page: Canara's dashboard right after Submit OTP, emulator run of
   * 2026-12-26): waited on once per step, bounded by AFTER_ACT_PAGE_MS, nothing typed or tapped.
   * True for the caller to read the page again once a new document is there, the page says a stop
   * of its own, or the adapter knows the page; false when the bound ends on an unknown page, or
   * when nothing was submitted (the caller then stops the login as before). A read step calls it
   * only after one of its own taps (the caller checks), with the same single bound per step.
   */
  private async awaitPageAfterAct(ctx: StepCtx, r: Read, goal: Goal): Promise<boolean> {
    // Only after a Login or code submit: a page that changed while a form was being filled still stops at once.
    if (goal.kind === 'login' && ctx.loginSubmits === 0 && ctx.otp.attempts === 0 && !ctx.accepted) return false;
    if (ctx.afterActUntil === null) ctx.afterActUntil = this.clock.now() + AFTER_ACT_PAGE_MS;
    for (;;) {
      const left = ctx.afterActUntil - this.clock.now();
      if (left <= 0) return false;
      await this.clock.sleep(Math.min(this.opts.pollMs, left), ctx.run.signal);
      let now: Read;
      try {
        now = await this.read(ctx, ctx.run.signal, false);
      } catch (e) {
        if (e instanceof StepFailure) return true;
        if (isAbortError(e) || ctx.run.signal.aborted) throw e;
        if (e instanceof PageDialogError || e instanceof ProviderMaintenanceError) throw e;
        continue;
      }
      if (now.state.loadId !== r.state.loadId || now.state.navSeq !== r.state.navSeq) return true;
      if (now.c.view === 'security_prompt' || now.c.notice === 'locked' || now.c.notice === 'bad_credentials') return true;
      const tapped = ctx.tapped.get(docKey(now.state));
      const d = ctx.adapter.next(goal.kind === 'login' ? { ...goal, tapped: tapped ? [...tapped] : [] } : goal, now.page, now.c);
      if (d.type === 'blocked' && d.reason === 'unknown_page') continue;
      return true;
    }
  }

  /**
   * A login page the adapter does not know yet, on the provider's sign-in address, before the app
   * typed anything, submitted, or asked a code in this step: a single-page app may still be drawing
   * its form after the load went idle (SBI's and Canara's frames on a phone). Taps the adapter made
   * on its own (Groww's "Log in") do not count: they type and submit nothing. Waits, bounded by
   * LATE_LOGIN_PAGE_MS per step, and returns true for the caller to read the page again once a new
   * document is there, once the page says a stop of its own (a security prompt, a lock, a refusal),
   * or once the adapter no longer calls the page unknown and reads the same verdict and form on two
   * polls in a row (a form caught half drawn is not acted on). When the bound ends it returns true
   * if the last poll read a page the adapter knows (the caller acts on it as on any read), else
   * false. Also called for a sign-in page whose form is not drawn yet (handleLoginPage). False, without waiting, in user_types or a hand-over login, after anything was typed,
   * submitted or asked, or on an address that is not the sign-in page: the caller then stops the
   * login. A dialog or maintenance refusal during the wait ends the step with its own code.
   */
  private async awaitLateLoginPage(ctx: StepCtx, r: Read): Promise<boolean> {
    if (ctx.mode === 'user_types' || ctx.handOver) return false;
    if (ctx.typed || ctx.credentialsFilled.size > 0 || ctx.passwordCounted || ctx.loginSubmits > 0) return false;
    if (ctx.captcha.deadline !== null || ctx.otp.deadline !== null || ctx.captcha.attempts > 0) return false;
    const url = r.page.url;
    if (!this.isAllowedUrl(ctx.adapter, url) || ctx.adapter.urlState(url) !== 'pre_login') return false;
    if (ctx.lateLoginUntil === null) {
      ctx.lateLoginUntil = this.clock.now() + LATE_LOGIN_PAGE_MS;
      this.act(ctx, `Wait for ${ctx.adapter.displayName}'s page to load`);
    }
    // What the adapter makes of the page (its verdict and form selectors, never page text), from the last poll.
    let known: string | null = null;
    for (;;) {
      const left = ctx.lateLoginUntil - this.clock.now();
      // A known page still settling when the bound ends goes back to the caller, which acts on it as on any read.
      if (left <= 0) return known !== null;
      await this.clock.sleep(Math.min(this.opts.pollMs, left), ctx.run.signal);
      let now: Read;
      try {
        now = await this.read(ctx, ctx.run.signal, false);
      } catch (e) {
        // A page the engine cannot use: the caller reads it again and decides.
        if (e instanceof StepFailure) return true;
        if (isAbortError(e) || ctx.run.signal.aborted) throw e;
        // The window takes no more reads (a dialog left to the person, the bank's maintenance page):
        // the step ends with its own code (runStep maps both).
        if (e instanceof PageDialogError || e instanceof ProviderMaintenanceError) throw e;
        // A transient host error: keep waiting within the bound, as waitOnPage does.
        known = null;
        continue;
      }
      if (now.state.loadId !== r.state.loadId || now.state.navSeq !== r.state.navSeq) return true;
      // A stop the page itself says (a security prompt, a lock, a refusal): at once, so the caller fails with its own code.
      if (now.c.view === 'security_prompt' || now.c.notice === 'locked' || now.c.notice === 'bad_credentials') return true;
      const tapped = ctx.tapped.get(docKey(now.state));
      const d = ctx.adapter.next({ kind: 'login', mode: ctx.mode, tapped: tapped ? [...tapped] : [] }, now.page, now.c);
      if (d.type === 'blocked') {
        if (d.reason !== 'unknown_page') return true;
        known = null;
        continue;
      }
      // The same verdict and form on two polls in a row: the page is drawn (a form caught half drawn is not acted on).
      const seen = JSON.stringify([d, ctx.adapter.loginForm(now.page, now.c)]);
      if (known === seen) return true;
      known = seen;
    }
  }

  /** Records that the engine will load `url` in this login's session; a second time fails the step. */
  private claimUrl(ctx: StepCtx, url: string): void {
    const key = `${ctx.login.id} ${url}`;
    if (ctx.run.navigated.has(key)) fail('layout_changed');
    ctx.run.navigated.add(key);
  }

  /**
   * Waits, on the host's window state alone (no script), until the focused window has left the
   * document `at` (a new request or a new document). False after submitResponseMs without that.
   */
  private async awaitLeft(ctx: StepCtx, at: PageState): Promise<boolean> {
    const end = this.clock.now() + this.opts.submitResponseMs;
    for (;;) {
      const focused = (await this.host.windows(ctx.run.signal)).find((w) => w.focused);
      if (!focused || focused.loadId !== at.loadId || focused.navSeq !== at.navSeq) return true;
      const left = end - this.clock.now();
      if (left <= 0) return false;
      await this.clock.sleep(Math.min(NAV_POLL_MS, left), ctx.run.signal);
    }
  }

  /** Returns whether the host acted (false: it refused because the page changed or a blocker showed). */
  private async perform(ctx: StepCtx, action: Action, at: PageState): Promise<boolean> {
    switch (action.type) {
      case 'click': {
        this.act(ctx, `Click "${safeLabel(action.label)}"`);
        let acted = true;
        try {
          // A click's own blockers (a tap inside the one dialog the adapter's blockers refuse), never none.
          const own = Array.isArray(action.blockers) && action.blockers.length > 0 ? action.blockers : undefined;
          await this.host.click(action.selector, this.guard(ctx, at, own), ctx.run.signal);
        } catch (e) {
          // During a read, a control gone between the read and the tap means the page is changing in
          // place (SBI's "View all accounts", emulator run of 2026-12-26): read it again. Bounded by the
          // per-page click count. Never in a login step, where a missing control stops the login.
          const gone = ctx.step.kind !== 'login' && e instanceof TargetRefusedError && e.code === 'NOT_FOUND';
          if (!(e instanceof PageChangedError) && !gone) throw e;
          acted = false;
        }
        await this.settle(ctx);
        return acted;
      }
      case 'navigate':
        this.assertAllowedUrl(ctx.adapter, action.url);
        this.act(ctx, `Open ${safeLabel(action.label)}`);
        try {
          await this.host.navigate(action.url, this.guard(ctx, at), ctx.run.signal);
        } catch (e) {
          if (!(e instanceof PageChangedError)) throw e;
          await this.settle(ctx);
          return false;
        }
        // The host may report idle before the bank's request is even under way: never read (and act
        // on) the document the navigation was asked on again. A page that never leaves fails the step.
        if (!(await this.awaitLeft(ctx, at))) fail('layout_changed');
        await this.settle(ctx);
        return true;
      case 'waitFor':
        this.act(ctx, `Wait for ${safeLabel(action.label)}`);
        await this.waitTraced(ctx, action.condition, Math.min(action.timeoutMs, this.opts.userWaitMs), ctx.run.signal);
        return true;
    }
  }

  // ---- reads ----------------------------------------------------------------

  /** Reaches the page that shows `target` and reads every holding of it, checked. */
  private async doRead(ctx: StepCtx, target: TargetKind): Promise<HoldingRead[]> {
    const sections = ctx.adapter.sections?.[target];
    if (sections !== undefined) return cleanHoldings(await this.readSections(ctx, target, sections), target, MAX_SECTIONS_ROWS);
    const goal: Goal = { kind: 'read', target: { kind: target, recordDate: ctx.run.run.recordDate } };
    if (ctx.adapter.groupReaders?.[target]) {
      if (!groupsDeclarationOk(ctx.adapter, target)) return fail('layout_changed');
      return cleanHoldings(await this.readGroups(ctx, goal, await this.driveRead(ctx, goal)), target);
    }
    const r = await this.driveRead(ctx, goal);
    const reader = ctx.adapter.detailReaders?.[target];
    const raw = reader
      ? await this.readDetails(ctx, goal, r)
      : ctx.adapter.pagers?.[target]
        ? await this.readPages(ctx, goal, r)
        : ctx.adapter.extractHoldings(r.page, goal.target);
    return cleanHoldings(raw, target);
  }

  /**
   * A target split over pages, one part each (ProviderAdapter.sections): reach each part in its
   * order, read and check it (at most MAX_LIST_ROWS each), and return every part's holdings
   * together, checked again by the caller as one read (a holding in two parts, more than
   * MAX_SECTIONS_ROWS in all).
   * A declaration that is not a short list of distinct value-free words, or that is combined with
   * a pager or a detail reader, is layout_changed before anything is tapped. Any part that cannot
   * be reached or read ends the step the way a single page would, so no part is saved alone.
   */
  private async readSections(ctx: StepCtx, target: TargetKind, sections: readonly string[]): Promise<HoldingRead[]> {
    if (!sectionsDeclarationOk(ctx.adapter, target)) return fail('layout_changed');
    const all: HoldingRead[] = [];
    for (const section of sections) {
      const goal: Goal = { kind: 'read', target: { kind: target, section, recordDate: ctx.run.run.recordDate } };
      const r = await this.driveRead(ctx, goal);
      // Each part is checked as it is read, so a part in doubt stops the step before another page is opened.
      if (ctx.adapter.groupReaders?.[target]) all.push(...(await this.readGroups(ctx, goal, r)));
      else all.push(...cleanHoldings(ctx.adapter.extractHoldings(r.page, goal.target), target));
    }
    return all;
  }

  /**
   * A list of groups, each with its own page of holdings (ProviderAdapter.groupReaders): list the
   * groups on the page `first` (where `next` said ready), then reach each group's page in turn
   * with a goal naming it, read its holdings, and require them to add up to the value the list
   * showed for that group, within a paisa per holding. An empty or doubtful list, a group that
   * does not add up, or more than MAX_LIST_ROWS groups or holdings is layout_changed: a part of the
   * list is never saved as all of it.
   */
  private async readGroups(ctx: StepCtx, goal: Goal & { kind: 'read' }, first: Read): Promise<HoldingRead[]> {
    const target = goal.target.kind;
    const reader = ctx.adapter.groupReaders?.[target];
    if (!reader || !groupsDeclarationOk(ctx.adapter, target)) return fail('layout_changed');
    const rows = reader.list(first.page, goal.target);
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_LIST_ROWS) return fail('layout_changed');
    for (const row of rows) {
      if (typeof row !== 'object' || row === null || typeof row.ref !== 'string' || !ROW_REF.test(row.ref) || !validPaise(row.valuePaise)) fail('layout_changed');
    }
    if (new Set(rows.map((x) => x.ref)).size !== rows.length) fail('layout_changed');
    const all: HoldingRead[] = [];
    for (const row of rows.map((x) => ({ ref: x.ref, valuePaise: x.valuePaise }))) {
      const g: Goal = { kind: 'read', target: { ...goal.target, group: row.ref } };
      const r = await this.driveRead(ctx, g);
      const held = cleanHoldings(ctx.adapter.extractHoldings(r.page, g.target), target);
      const sum = held.reduce((t, h) => t + h.valuePaise, 0);
      if (!Number.isSafeInteger(sum) || Math.abs(sum - row.valuePaise) > held.length) fail('layout_changed');
      all.push(...held);
      if (all.length > MAX_LIST_ROWS) fail('layout_changed');
    }
    return all;
  }

  /**
   * A paged list: read each page in turn, from the first, until the pages add up to the list's
   * total. Every page must start right after the last one and show exactly its own rows; anything
   * else is layout_changed: a part of the list is never saved as all of it.
   */
  private async readPages(ctx: StepCtx, goal: Goal & { kind: 'read' }, first: Read): Promise<HoldingRead[]> {
    const pager = ctx.adapter.pagers?.[goal.target.kind];
    if (!pager) return fail('layout_changed');
    const valid = (p: ListPosition | null, total?: number): p is ListPosition =>
      !!p && [p.from, p.to, p.total].every((n) => Number.isInteger(n)) && p.from >= 1 && p.to >= p.from && p.to <= p.total &&
      (total === undefined || p.total === total);
    let at = first;
    let pos = pager.position(at.page);
    const rows = ctx.adapter.extractHoldings(at.page, goal.target);
    if (!Array.isArray(rows)) return fail('layout_changed');
    if (pos === null) return rows;
    if (!valid(pos) || pos.from !== 1 || pos.total > MAX_LIST_ROWS || rows.length !== pos.to - pos.from + 1) fail('layout_changed');
    const total = pos.total;
    const pages: ParsedPage[] = [at.page];
    // What a page's rows say, to tell a page that is still showing the previous page's rows apart.
    const rowsKey = (h: unknown) => (Array.isArray(h) ? JSON.stringify(h.map((x) => [x?.valuePaise, x?.maturityDate, x?.units])) : null);
    let lastKey = rowsKey(rows);
    while (pos.to < total) {
      const want = pos.to + 1;
      const click = pager.next(at.page);
      if (!click || click.type !== 'click') return fail('layout_changed');
      const el = at.page.doc.querySelector(click.selector);
      if (!el || !isTargetActionable(el)) fail('layout_changed');
      await this.perform(ctx, click, at.state);
      // The next page is drawn in place (same document and view), and a bank may draw it in stages
      // (HDFC, emulator run of 2026-12-26: the list gone, then the new range over the old rows, then
      // its rows). Wait, bounded, until it shows the next range, the adapter would read it, and its
      // rows are no longer the previous page's.
      const drawn = (x: Read) => {
        try {
          return pager.position(x.page)?.from === want && ctx.adapter.next(goal, x.page, x.c).type === 'ready' && rowsKey(ctx.adapter.extractHoldings(x.page, goal.target)) !== lastKey;
        } catch {
          return false;
        }
      };
      await this.awaitResponse(ctx, at.state, drawn);
      at = await this.driveRead(ctx, goal);
      const p = pager.position(at.page);
      if (!valid(p, total) || p.from !== want) return fail('layout_changed');
      const more = ctx.adapter.extractHoldings(at.page, goal.target);
      if (!Array.isArray(more) || more.length !== p.to - p.from + 1) fail('layout_changed');
      // Still the previous page's rows under the new range: never saved as the next page.
      if (rowsKey(more) === lastKey) fail('layout_changed');
      lastKey = rowsKey(more);
      rows.push(...more);
      pages.push(at.page);
      pos = p;
    }
    if (rows.length !== total) fail('layout_changed');
    if (!pager.holdings) return rows;
    const whole = pager.holdings(pages, goal.target);
    if (!Array.isArray(whole) || whole.length !== total) fail('layout_changed');
    return whole;
  }

  /**
   * One detail page per row: list the rows on the list page, then for each row come back to that
   * page, check the row is still the same, open it, require a detail page, and read it. Any
   * surprise is layout_changed: a half-read list is never saved.
   */
  private async readDetails(ctx: StepCtx, goal: Goal & { kind: 'read' }, first: Read): Promise<HoldingRead[]> {
    const reader = ctx.adapter.detailReaders?.[goal.target.kind];
    if (!reader) return fail('layout_changed');
    const rows = reader.list(first.page, goal.target);
    if (!Array.isArray(rows) || rows.length > MAX_LIST_ROWS) fail('layout_changed');
    for (const row of rows) {
      if (typeof row.ref !== 'string' || !ROW_REF.test(row.ref) || !validPaise(row.valuePaise)) fail('layout_changed');
      if (row.last4 !== undefined && (typeof row.last4 !== 'string' || !LAST4.test(row.last4))) fail('layout_changed');
    }
    // Two rows with one key would open the same detail page twice.
    if (new Set(rows.map((x) => x.ref)).size !== rows.length) fail('layout_changed');
    const sameRow = (x: DetailRow | undefined, row: DetailRow) =>
      !!x && x.valuePaise === row.valuePaise && (x.last4 ?? null) === (row.last4 ?? null);
    const out: { row: DetailRow; detail: ReturnType<typeof reader.read> }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const at = i === 0 ? first : await this.driveRead(ctx, goal);
      // The list must still show this row unchanged under its key (rows can move between visits).
      const now = reader.list(at.page, goal.target);
      if (!Array.isArray(now) || !sameRow(now.find((x) => x.ref === row.ref), row)) fail('layout_changed');
      const open = reader.open(at.page, row.ref);
      if (!open || open.type !== 'click') return fail('layout_changed');
      const el = at.page.doc.querySelector(open.selector);
      if (!el || !isTargetActionable(el)) fail('layout_changed');
      await this.perform(ctx, open, at.state);
      let d = await this.read(ctx);
      if (SAME(d.state, at.state)) {
        // A detail view loaded by XHR: give it the bounded response time before judging.
        await this.awaitResponse(ctx, at.state);
        d = await this.read(ctx);
      }
      if (d.c.view === 'security_prompt') fail('security_prompt');
      if (d.c.notice === 'locked') fail('locked');
      if (d.c.view === 'login') fail('session_lost');
      // A dialog or prompt on the detail page stops the read before anything is taken from it; on
      // any other page only the provider saying the session ended changes the code.
      const verdict = ctx.adapter.next(goal, d.page, d.c);
      if (d.c.view !== 'detail') fail(verdict.type === 'blocked' && verdict.reason === 'session_lost' ? 'session_lost' : 'layout_changed');
      if (verdict.type === 'blocked') {
        const reasons = { security_prompt: 'security_prompt', locked: 'locked', session_lost: 'session_lost', unknown_page: 'layout_changed' } as const;
        fail(reasons[verdict.reason]);
      }
      const detail = reader.read(d.page);
      if (detail.valuePaise !== undefined && detail.valuePaise !== row.valuePaise) fail('layout_changed');
      if (row.last4 !== undefined && detail.last4 !== undefined && detail.last4 !== row.last4) fail('layout_changed');
      out.push({ row: { ...row }, detail: { ...detail } });
    }
    const holdings = reader.holdings(out);
    if (!Array.isArray(holdings) || holdings.length !== rows.length) fail('layout_changed');
    return holdings;
  }

  /** Hands one target's checked holdings to the sink. Only the sink's own reason is stored on failure. */
  private async saveHoldings(ctx: StepCtx, target: TargetKind, holdings: HoldingRead[]): Promise<void> {
    try {
      await this.sink.saveHoldings(
        {
          runId: ctx.run.run.id,
          recordDate: ctx.run.run.recordDate,
          loginId: ctx.login.id,
          memberId: ctx.login.memberId,
          provider: ctx.login.provider,
          target,
          holdings,
        },
        ctx.run.signal,
      );
    } catch (e) {
      if (isAbortError(e) && ctx.run.signal.aborted) throw e;
      // Only the sink's own reason is stored; any other error says nothing safe to keep.
      fail(e instanceof SaveError ? e.code : 'save_failed');
    }
    ctx.run.results.set(ctx.step.id, { count: holdings.length, totalPaise: holdings.reduce((t, h) => t + h.valuePaise, 0) });
    ctx.run.emit({
      type: 'holdings_saved',
      at: this.clock.now(),
      runId: ctx.run.run.id,
      stepId: ctx.step.id,
      loginId: ctx.login.id,
      target,
      count: holdings.length,
    });
  }

  // ---- host helpers -----------------------------------------------------------

  /**
   * Snapshots the focused window and classifies it. A new tab the bank opened
   * is followed first. A tab still on about:blank is given time to load.
   */
  private async read(ctx: StepCtx, signal: AbortSignal = ctx.run.signal, follow = true): Promise<Read> {
    if (follow) await this.followNewWindows(ctx, signal);
    let snap = await this.snapshotLoaded(ctx, signal);
    for (let i = 0; i < 3 && snap.url === 'about:blank'; i++) {
      await this.waitTraced(ctx, { kind: 'idle' }, this.opts.settleMs, signal);
      snap = await this.snapshotLoaded(ctx, signal);
    }
    // The bank's own maintenance page (a redirect the host let through): the bank is down.
    if (isMaintenancePage(ctx.adapter, snap.url)) {
      this.tracePage(ctx, snap.url, null, null);
      fail('provider_maintenance');
    }
    if (!this.isAllowedUrl(ctx.adapter, snap.url)) {
      this.tracePage(ctx, snap.url, null, null);
      fail('unexpected_origin');
    }
    const page: ParsedPage = { url: snap.url, title: snap.title, doc: this.parseHtml(snap.html) };
    const c = ctx.adapter.classify(page);
    this.tracePage(ctx, snap.url, c.view, c.notice ?? null);
    return {
      page,
      c,
      state: { loadId: snap.loadId, navSeq: snap.navSeq, view: c.view, notice: c.notice, origin: originOf(snap.url) as string, shape: shapeOf(page.doc) },
    };
  }

  /**
   * Snapshots the focused window once its page is there. The host refuses to read a window that is
   * still loading (PageChangedError, after its own short wait); a bank page that is slow to arrive
   * (PNB's login page can take a minute or more) is waited for,
   * bounded by pageLoadMs, with the bar saying so, instead of failing the step as host_error. A page
   * that never arrives fails the step as page_not_loaded. Nothing is typed or tapped meanwhile.
   */
  private async snapshotLoaded(ctx: StepCtx, signal: AbortSignal): Promise<PageSnapshot> {
    // Timed from the host's first refusal (its own short wait before refusing is not counted).
    let since: number | null = null;
    for (;;) {
      try {
        const snap = await this.host.snapshot(signal);
        // The page came after all: a later slow page of this step gets its own wait.
        ctx.pageLoadTimedOut = false;
        return snap;
      } catch (e) {
        if (!(e instanceof PageChangedError) || signal.aborted) throw e;
      }
      if (ctx.pageLoadTimedOut || ctx.pageLoadMs <= 0) fail('page_not_loaded');
      if (since === null) {
        since = this.clock.now();
        this.act(ctx, `Wait for ${ctx.adapter.displayName}'s page to load`);
        ctx.run.emit({ type: 'diag_page', at: since, runId: ctx.run.run.id, stepId: ctx.step.id, page: null, view: null, notice: null, loading: true });
      }
      const left = ctx.pageLoadMs - (this.clock.now() - since);
      if (left <= 0) {
        ctx.pageLoadTimedOut = true;
        fail('page_not_loaded');
      }
      await this.waitTraced(ctx, { kind: 'idle' }, Math.min(left, this.opts.settleMs), signal);
    }
  }

  /**
   * The bank opened a new tab (PNB does after login): switch to the newest one
   * on the bank's origins. A tab on any other site is left alone. A window is
   * remembered as seen only once handled, so a failed switch is tried again.
   */
  private async followNewWindows(ctx: StepCtx, signal: AbortSignal, checkOld = true): Promise<string | null> {
    const wins = await this.host.windows(signal);
    const fresh = wins.filter((w) => !ctx.run.knownWindows.has(w.id));
    const bankTabs = fresh.filter((w) => w.url === 'about:blank' || this.isAllowedUrl(ctx.adapter, w.url));
    for (const w of fresh) if (!bankTabs.includes(w)) ctx.run.knownWindows.add(w.id);
    const target = bankTabs[bankTabs.length - 1];
    if (target && checkOld) {
      // Before leaving the current tab, make sure the bank did not put its security prompt there.
      const current = wins.find((w) => w.focused);
      if (current && this.isAllowedUrl(ctx.adapter, current.url)) {
        const snap = await this.snapshotLoaded(ctx, signal);
        const c = ctx.adapter.classify({ url: snap.url, title: snap.title, doc: this.parseHtml(snap.html) });
        if (c.view === 'security_prompt') fail('security_prompt');
      }
    }
    if (!target && !wins.some((w) => w.focused)) {
      const back = await this.refocus(ctx, wins, signal);
      if (back) return back;
    }
    if (target) {
      this.act(ctx, 'Switch to the new provider tab');
      await this.host.focusWindow(target.id, signal);
      for (const w of bankTabs) ctx.run.knownWindows.add(w.id);
      await this.waitTraced(ctx, { kind: 'idle' }, this.opts.settleMs, signal);
      return target.url;
    }
    return wins.find((w) => w.focused)?.url ?? null;
  }

  /** The focused window's URL, read natively (no script). Follows a new bank tab first. */
  private async focusedUrl(ctx: StepCtx): Promise<string | null> {
    return (await this.focusedWindow(ctx))?.url ?? null;
  }

  private async focusedWindow(ctx: StepCtx): Promise<WindowInfo | null> {
    // Native only: the old tab is not read here (user_types before login).
    await this.followNewWindows(ctx, ctx.run.signal, false);
    const wins = await this.host.windows(ctx.run.signal);
    const focused = wins.find((w) => w.focused);
    // The host refused a redirect to the bank's maintenance page there (or let one through).
    if (focused && (focused.maintenance === true || isMaintenancePage(ctx.adapter, focused.url))) fail('provider_maintenance');
    return focused ?? null;
  }

  /** The focused tab closed itself (a popup): go back to the newest bank tab. Native calls only. */
  private async refocus(ctx: StepCtx, wins: WindowInfo[], signal: AbortSignal): Promise<string | null> {
    const back = [...wins].reverse().find((w) => this.isAllowedUrl(ctx.adapter, w.url));
    if (!back) return null;
    this.act(ctx, 'Return to the provider tab');
    await this.host.focusWindow(back.id, signal);
    return back.url;
  }

  /** Native wait until no navigation is in flight (see the host contract). */
  private async settle(ctx: StepCtx): Promise<void> {
    const wins = await this.host.windows(ctx.run.signal);
    if (wins.length && !wins.some((w) => w.focused)) await this.refocus(ctx, wins, ctx.run.signal);
    await this.waitTraced(ctx, { kind: 'idle' }, this.opts.settleMs, ctx.run.signal);
  }

  /**
   * host.waitFor, with its start and its outcome told as diag_wait for the refresh log. The event
   * carries the condition's kind, the adapter's selector (a code constant), the limit and whether it
   * was met: never a page value. A wait that throws (an abort) ends with no `met`.
   */
  private async waitTraced(ctx: StepCtx, condition: WaitCondition, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
    const rs = ctx.run;
    const waitId = ++rs.waitSeq;
    const selector = condition.kind === 'selector' || condition.kind === 'filled' ? condition.selector : null;
    const base = { runId: rs.run.id, stepId: ctx.step.id, waitId, kind: condition.kind, selector, timeoutMs } as const;
    rs.emit({ type: 'diag_wait', at: this.clock.now(), phase: 'start', ...base });
    let met: boolean | undefined;
    try {
      met = await this.host.waitFor(condition, timeoutMs, signal);
      return met;
    } finally {
      rs.emit({ type: 'diag_wait', at: this.clock.now(), phase: 'end', ...base, ...(met === undefined ? {} : { met }) });
    }
  }

  /** The page the engine read, as its origin and path under the path rule (page-path.ts), for the refresh log. */
  private tracePage(ctx: StepCtx, url: string, view: View | null, notice: PageNotice | null): void {
    ctx.run.emit({
      type: 'diag_page',
      at: this.clock.now(),
      runId: ctx.run.run.id,
      stepId: ctx.step.id,
      page: pagePath(url, ctx.adapter.origins),
      view,
      notice,
      loading: false,
    });
  }

  private isAllowedUrl(adapter: ProviderAdapter, url: string): boolean {
    const origin = originOf(url);
    return origin !== null && origin.startsWith('https://') && adapter.origins.includes(origin);
  }

  private assertAllowedUrl(adapter: ProviderAdapter, url: string): void {
    if (!this.isAllowedUrl(adapter, url)) fail('unexpected_origin');
  }

  private guard(ctx: StepCtx, s: PageState, blockers: readonly string[] = ctx.adapter.blockers): ActGuard {
    return { origin: s.origin, loadId: s.loadId, navSeq: s.navSeq, blockers };
  }

  // ---- status, events, summary ----------------------------------------------

  private async setStatus(rs: RunState, step: RefreshStep, patch: { status: StepStatus; startedAt?: number }): Promise<void> {
    if (step.status === patch.status && patch.startedAt === undefined) return;
    Object.assign(step, patch);
    await this.persist(() => this.store.updateStep(step.id, patch));
    rs.emit({ type: 'step_changed', at: this.clock.now(), runId: rs.run.id, step: this.view(rs, step) });
  }

  private async finishStep(rs: RunState, step: RefreshStep, status: StepStatus, errorCode: ErrorCode | null): Promise<void> {
    const patch = { status, errorCode, finishedAt: this.clock.now() };
    Object.assign(step, patch);
    await this.persist(() => this.store.updateStep(step.id, patch));
    rs.emit({ type: 'step_changed', at: this.clock.now(), runId: rs.run.id, step: this.view(rs, step) });
  }

  private async skipRemaining(rs: RunState, code: ErrorCode): Promise<void> {
    for (const s of rs.steps) {
      if (s.status === 'pending') await this.finishStep(rs, s, 'skipped', code);
    }
  }

  private async needsUser(
    ctx: StepCtx,
    kind: NeedsUserKind,
    inApp: boolean,
    attempt: number,
    maxAttempts: number,
    deadline: number,
    image?: PromptRequest['image'],
    /** On-page only: the app types the rest of the form and taps the bank's button itself once this is in. */
    appFinishes?: boolean,
    /** login on the bank page, outside user_types: what the person does there (see LoginHelp). */
    loginHelp?: LoginHelp,
    /** In-app CAPTCHA only: the site replaced the picture, so the person's last answer was not sent. */
    pictureChanged?: boolean,
    /** In-app OTP only: the prompt offers to send a new code (CodeForm.resend). */
    canResend?: boolean,
    /** In-app OTP only: the app just asked the page for a new code. */
    resent?: boolean,
  ): Promise<void> {
    const rs = ctx.run;
    await this.setStatus(rs, ctx.step, { status: 'needs_user' });
    rs.emit({
      type: 'needs_user',
      at: this.clock.now(),
      runId: rs.run.id,
      stepId: ctx.step.id,
      loginId: ctx.login.id,
      kind,
      inApp,
      attempt,
      maxAttempts,
      deadline,
      ...(image ? { image } : {}),
      ...(appFinishes ? { appFinishes: true } : {}),
      ...(loginHelp ? { loginHelp } : {}),
      ...(pictureChanged ? { pictureChanged: true } : {}),
      ...(canResend ? { canResend: true } : {}),
      ...(resent ? { resent: true } : {}),
    });
  }

  private cleared(ctx: StepCtx, outcome: 'answered' | 'page_moved_on' | 'timeout' | 'skipped' | 'cancelled'): void {
    ctx.run.emit({ type: 'needs_user_cleared', at: this.clock.now(), runId: ctx.run.run.id, stepId: ctx.step.id, outcome });
  }

  /**
   * Runs `body` with the bank page locked to the person (host.setPageLock): no touch or key of
   * theirs reaches the page while the app types a credential, CAPTCHA or OTP and taps Log In or
   * Submit, so nothing they do mixes into a submitted value. Taken before `body` and released
   * after it, also when it fails or is aborted. A lock the host refuses fails the step before
   * anything is typed.
   */
  private async withPageLock<T>(ctx: StepCtx, body: () => Promise<T>): Promise<T> {
    const lock = this.host.setPageLock?.bind(this.host);
    if (!lock) return body();
    await lock(true, ctx.run.signal);
    const emit = (locked: boolean) => ctx.run.emit({ type: 'page_lock', at: this.clock.now(), runId: ctx.run.run.id, stepId: ctx.step.id, locked });
    emit(true);
    try {
      return await body();
    } finally {
      // A release the host refused leaves the page locked, which errs toward the person's safety,
      // and the screen keeps saying so: it is told only of a release that happened.
      const released = await lock(false).then(
        () => true,
        () => false,
      );
      if (released) emit(false);
    }
  }

  private act(ctx: StepCtx, description: string): void {
    ctx.run.emit({ type: 'action', at: this.clock.now(), runId: ctx.run.run.id, stepId: ctx.step.id, description });
  }

  private view(rs: RunState, s: RefreshStep): StepView {
    const login = rs.logins.get(s.loginId);
    return {
      id: s.id,
      order: s.order,
      kind: s.kind,
      status: s.status,
      errorCode: s.errorCode,
      loginId: s.loginId,
      loginLabel: login?.label ?? '',
      provider: login?.provider ?? '',
      target: s.target,
      retryOf: s.retryOf,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
    };
  }

  private summary(rs: RunState): RunSummary {
    const steps = rs.steps.map((s) => this.view(rs, s));
    const results: TargetResult[] = [];
    for (const s of rs.steps) {
      if (s.kind !== 'read' || s.target === null) continue;
      const login = rs.logins.get(s.loginId);
      if (!login) continue;
      const r = rs.results.get(s.id);
      results.push({
        stepId: s.id,
        loginId: login.id,
        loginLabel: login.label,
        provider: login.provider,
        target: s.target,
        count: r ? r.count : null,
        totalPaise: r ? r.totalPaise : null,
        saved: !!r,
      });
    }
    return {
      runId: rs.run.id,
      recordDate: rs.run.recordDate,
      mode: rs.run.mode,
      parentRunId: rs.run.parentRunId,
      status: rs.run.status,
      startedAt: rs.run.startedAt,
      finishedAt: rs.run.finishedAt ?? this.clock.now(),
      steps,
      results,
      counts: {
        total: steps.length,
        done: steps.filter((s) => s.status === 'done').length,
        failed: steps.filter((s) => s.status === 'failed').length,
        skipped: steps.filter((s) => s.status === 'skipped').length,
      },
      retryableStepIds: steps.filter((s) => s.status !== 'done').map((s) => s.id),
      blockedLogins: this.blockedLogins(rs),
    };
  }

  /** Logins this run leaves blocked: the next run, retry or full, will not submit their password. */
  private blockedLogins(rs: RunState): LoginBlock[] {
    const out: LoginBlock[] = [];
    for (const [loginId, a] of rs.attempts) {
      const cause = a.cause ?? (a.ledger.refusedSubmits >= a.limit - 1 ? 'attempts_used' : null);
      if (cause) out.push({ loginId, loginLabel: a.loginLabel, providerName: a.providerName, cause, limit: a.limit });
    }
    for (const [loginId, f] of rs.failed) {
      if (!out.some((b) => b.loginId === loginId)) out.push({ loginId, ...f, cause: 'login_failed' });
    }
    return out;
  }
}

function groupByLogin(steps: RefreshStep[]): RefreshStep[][] {
  const groups: RefreshStep[][] = [];
  for (const s of steps) {
    const last = groups[groups.length - 1];
    if (last && last[0].loginId === s.loginId) last.push(s);
    else groups.push([s]);
  }
  return groups;
}

/**
 * The fixed code a host rejection carries (NOT_FOUND, NOT_LOCKED, a native BankWebView code), for
 * the refresh log. Only an upper-case code of 2 to 40 letters and _ is taken; never the message.
 */
function nativeCodeOf(e: unknown): string | null {
  if (e instanceof ProviderMaintenanceError) return 'PROVIDER_MAINTENANCE';
  if (e instanceof PageDialogError) return 'PAGE_DIALOG';
  if (e instanceof PageChangedError) return 'PAGE_CHANGED';
  const c = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof c === 'string' && /^[A-Z_]{2,40}$/.test(c) ? c : null;
}

/** Adapter labels are shown to the user; anything that does not look like a short fixed label is replaced. */
function safeLabel(label: string): string {
  return /^[A-Za-z0-9 .,'()&/-]{1,40}$/.test(label) ? label : 'page control';
}

const LAST4 = /^\d{4}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Logout is a bank's Logout button and its confirmation. */
const MAX_LOGOUT_CLICKS = 2;
/** The most logout clicks any adapter may ask for (ProviderAdapter.maxLogoutClicks). */
const MAX_LOGOUT_CLICKS_CAP = 4;
/** How long the engine waits for a sign-in's password step to open (LoginForm.passwordStep). */
const PASSWORD_STEP_WAIT_MS = 10_000;
/** The most an adapter's passwordStep.settleMs is honoured. */
const MAX_PASSWORD_STEP_SETTLE_MS = 3_000;
/** In autofill, a login page with nothing to fill gets at least this long, even late in the login window. */
const LOGIN_STEP_GRACE_MS = 60_000;
/** How long, per login step, a sign-in address whose page is not drawn yet is waited on (awaitLateLoginPage). */
const LATE_LOGIN_PAGE_MS = 20_000;
/** How long a page still loading after a submit or a read's tap is waited on, once per step (awaitPageAfterAct). */
const AFTER_ACT_PAGE_MS = 30_000;
/** Fields the vault could not give: kept after a send only as a new field (OWN_CODE_AFTER_PASSWORD). */
const VAULT_CODES: readonly ErrorCode[] = ['vault_locked', 'credentials_unreadable', 'credentials_missing'];
/**
 * Codes a login step keeps after a password went in: each says how the bank answered (a refusal, a
 * lock, an OTP step after it took the password, its security prompt), or that the person stopped the
 * run. A field the vault could not give (locked, unreadable, not saved) also keeps its code when it is a
 * new field after a send (Groww's PIN shows only after the bank took the password, so a refusal would
 * have shown first). Not on a second try of a form already sent (a wrong CAPTCHA), and not after the
 * person submitted a password themselves: the try already sent may have counted. Any other failure after a credential may have reached the bank
 * (credentialSent) is recorded as login_unconfirmed, a CAPTCHA timeout or skip after a submitted try
 * too: for a bank with no known limit the block is what stops tries piling up across runs. A
 * cancelled run keeps its code (the person stopped it and saw the page; recorded residual).
 */
const OWN_CODE_AFTER_PASSWORD: readonly ErrorCode[] = ['login_rejected', 'captcha_wrong', 'locked', 'otp_timeout', 'otp_wrong', 'security_prompt', 'cancelled', 'login_blocked', 'login_unconfirmed', ...VAULT_CODES];
/** CAPTCHA pictures a site may replace during one ask before the login stops (Canara replaces one now and then). */
const MAX_CAPTCHA_PICTURE_CHANGES = 2;

/** How many times one login step may ask the page for a new code through the app (CodeForm.resend). */
const MAX_CODE_RESENDS = 2;

/** The resend control shows, once (a selector the parser rejects, none or two: not offered). */
function resendShown(doc: Document, selector: string): boolean {
  try {
    const all = doc.querySelectorAll(selector);
    return all.length === 1 && isTargetActionable(all[0]);
  } catch {
    return false;
  }
}

/** How long a CAPTCHA picture may take to be redrawn after the fields before it are typed, and how often it is looked at. */
const CAPTCHA_REDRAW_MS = 4_000;
const CAPTCHA_REDRAW_POLL_MS = 500;

/** The address of the one picture `selector` names, or null (no single picture, or no address). */
function pictureOf(doc: Document, selector: string): string | null {
  try {
    const all = doc.querySelectorAll(selector);
    return all.length === 1 ? all[0].getAttribute('src') : null;
  } catch {
    // A selector the parser rejects: no picture to compare, the check is off for this ask.
    return null;
  }
}

/**
 * A hand-over login's fill tries on pages that changed under it, and its looks at a sign-in form
 * whose fields it will not type into, before it gives up and the person types.
 */
const HANDOVER_FILL_TRIES = 3;
/** The most one-character boxes a code may be typed into (CodeForm.boxes). */
const MAX_CODE_BOXES = 12;
/** One control on one document: enough for popups the page shows one after another in place. */
const MAX_CLICKS_PER_DOC = 5;
/**
 * One control in one search for a group's page (groupReaders): the way there is a few taps, each
 * once. A third tap of one control means the list and the group's page do not agree (a card that
 * opens another group's page), and the search stops instead of going back and forth.
 */
const MAX_TAPS_PER_GROUP_SEARCH = 2;
/** Navigations an adapter may ask for in one driveRead (one goal-page search) before the step fails as layout_changed. */
const MAX_NAVIGATES_PER_STEP = 3;
/** How often awaitLeft looks at the window state after a navigation. */
const NAV_POLL_MS = 100;

const docKey = (s: PageState) => `${s.loadId}|${s.navSeq}`;

/** The text of the one element `selector` names, or null: compared only, never logged. */
function controlText(doc: Document, selector: string): string | null {
  let els: NodeListOf<Element>;
  try {
    els = doc.querySelectorAll(selector);
  } catch {
    return null;
  }
  return els.length === 1 ? (els[0].textContent ?? '').replace(/\s+/g, ' ').trim() : null;
}

/** djb2 over the page markup: tells two versions of a document apart, holds no page content. */
function shapeOf(doc: Document): string {
  const html = doc.documentElement?.outerHTML ?? '';
  let h = 5381;
  for (let i = 0; i < html.length; i++) h = ((h << 5) + h + html.charCodeAt(i)) | 0;
  return `${html.length}:${(h >>> 0).toString(16)}`;
}
/** More rows than this in one list is taken as a page the adapter misread. */
const MAX_LIST_ROWS = 50;
/** The most parts one target may be split into (ProviderAdapter.sections), and the shape of their names. */
const MAX_SECTIONS = 8;
const SECTION_WORD = /^[a-z][a-z0-9_]{0,23}$/;
/**
 * The most holdings one read split over parts may save: each part still holds at most
 * MAX_LIST_ROWS. The database saves at most 200 values in one call, which also carries a 0 for
 * each sold position and each typed account taken over. A save over that is refused (the step
 * ends save_refused and no value is saved), so 100 leaves room for the rest.
 */
const MAX_SECTIONS_ROWS = 100;

/**
 * Whether `adapter` splits `target` over parts in a way the engine reads: a list of 1 to
 * MAX_SECTIONS distinct plain words, for a target it reads, with no pager or detail reader for it,
 * and a group reader (if any) that groupsDeclarationOk accepts.
 * True also when it does not split `target` at all. adapter-registry.test.ts runs it on every ported adapter.
 */
export function sectionsDeclarationOk(adapter: Pick<ProviderAdapter, 'sections' | 'targets' | 'pagers' | 'detailReaders' | 'groupReaders'>, target: TargetKind): boolean {
  const sections = adapter.sections?.[target];
  if (sections === undefined) return true;
  return (
    Array.isArray(sections) &&
    sections.length >= 1 &&
    sections.length <= MAX_SECTIONS &&
    sections.every((s) => typeof s === 'string' && SECTION_WORD.test(s)) &&
    new Set(sections).size === sections.length &&
    adapter.targets.includes(target) &&
    !adapter.pagers?.[target] &&
    !adapter.detailReaders?.[target] &&
    groupsDeclarationOk(adapter, target)
  );
}

/**
 * Whether `adapter` reads `target` through a group reader in a way the engine accepts: one with a
 * `list` function, for a target it reads, with no pager or detail reader for it. True also when it
 * has no group reader for `target`. adapter-registry.test.ts runs it on every ported adapter.
 */
export function groupsDeclarationOk(adapter: Pick<ProviderAdapter, 'targets' | 'pagers' | 'detailReaders' | 'groupReaders'>, target: TargetKind): boolean {
  const reader = adapter.groupReaders?.[target];
  if (reader === undefined) return true;
  return typeof reader?.list === 'function' && adapter.targets.includes(target) && !adapter.pagers?.[target] && !adapter.detailReaders?.[target];
}

/** Row keys are short and value-free (an index, or a hash such as a fund house's key), so they can never carry page text. */
const ROW_REF = /^[A-Za-z0-9_-]{1,16}$/;
/** holdings.ref: a short value-free id (last 4 digits, a scheme code, a date key). Matches the column check. */
const HOLDING_REF = /^[A-Za-z0-9._-]{1,40}$/;
/** A holding label is a fixed word or two from the adapter's code (Savings, Fixed deposit), never page text. */
const HOLDING_LABEL = /^[A-Za-z][A-Za-z ]{0,39}$/;

function validPaise(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function validIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/**
 * Rebuilds each holding from known keys only, so nothing else an adapter returns (such as page
 * text) reaches the sink, and refuses the whole read (layout_changed) on any value it cannot vouch
 * for: an unknown kind, a ref or label that could carry page text, a non-integer or negative
 * amount, a bad date, or two holdings with one key.
 */
export function cleanHoldings(raw: unknown, target: TargetKind, maxRows: number = MAX_LIST_ROWS): HoldingRead[] {
  if (!Array.isArray(raw) || raw.length > maxRows) return fail('layout_changed');
  const allowed = TARGET_HOLDING_KINDS[target];
  const out: HoldingRead[] = [];
  const keys = new Set<string>();
  for (const h of raw as unknown[]) {
    if (typeof h !== 'object' || h === null) fail('layout_changed');
    const x = h as Record<string, unknown>;
    if (typeof x.kind !== 'string' || !Object.prototype.hasOwnProperty.call(HOLDING_KINDS, x.kind) || !allowed.includes(x.kind as HoldingRead['kind'])) fail('layout_changed');
    if (typeof x.ref !== 'string' || !HOLDING_REF.test(x.ref)) fail('layout_changed');
    if (typeof x.label !== 'string' || !HOLDING_LABEL.test(x.label)) fail('layout_changed');
    // A bank account can be overdrawn; every other holding is worth 0 or more.
    const signed = TARGET_HOLDING_KINDS.balances.includes(x.kind as HoldingRead['kind']);
    if (typeof x.valuePaise !== 'number' || !Number.isSafeInteger(x.valuePaise) || (!signed && x.valuePaise < 0)) fail('layout_changed');
    const clean: HoldingRead = { ref: x.ref as string, kind: x.kind as HoldingRead['kind'], label: x.label as string, valuePaise: x.valuePaise as number };
    if (x.units !== undefined) {
      if (typeof x.units !== 'number' || !Number.isFinite(x.units) || x.units < 0) fail('layout_changed');
      clean.units = x.units as number;
    }
    if (x.priceMicros !== undefined) {
      if (!validPaise(x.priceMicros)) fail('layout_changed');
      clean.priceMicros = x.priceMicros as number;
    }
    if (x.maturityDate !== undefined) {
      if (!validIsoDate(x.maturityDate)) fail('layout_changed');
      clean.maturityDate = x.maturityDate as string;
    }
    const key = `${HOLDING_KINDS[clean.kind]}|${clean.kind}|${clean.ref}`;
    if (keys.has(key)) fail('layout_changed');
    keys.add(key);
    out.push(clean);
  }
  return out;
}

/** The page's origin and path, the parts a maintenance page is matched on; null for a non-https URL. */
function originAndPath(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? `${u.origin}${u.pathname}` : null;
  } catch {
    return null;
  }
}

/** True when `url` is one of the adapter's maintenance pages (same https origin and path; the query is ignored). */
export function isMaintenancePage(adapter: ProviderAdapter, url: string): boolean {
  const at = originAndPath(url);
  return at !== null && (adapter.maintenancePages ?? []).some((p) => originAndPath(p) === at);
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function defaultId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
