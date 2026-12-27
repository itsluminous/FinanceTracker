import type { LoginBlock } from './attempts';
import type { CapturedImage, ErrorCode, LoginMode, PageNotice, RunMode, RunStatus, StepKind, StepStatus, TargetKind, View } from './types';

/**
 * Event contract for the Refresh dialog (Option 1 with Option 3's stepper,
 * retry choice and end summary). The UI renders from these alone. No event
 * carries a credential, OTP, CAPTCHA answer, page HTML, full URL or full
 * account number; URLs are reduced to their origin, holdings to counts and totals.
 */

export interface StepView {
  id: string;
  order: number;
  kind: StepKind;
  status: StepStatus;
  errorCode: ErrorCode | null;
  loginId: string;
  /** From Settings, for example "HDFC savings". */
  loginLabel: string;
  /** The provider id (registry), so the UI can name it. */
  provider: string;
  /** What a read step reads; null for a login step. */
  target: TargetKind | null;
  retryOf: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

/** One read step's outcome for the summary. */
export interface TargetResult {
  stepId: string;
  loginId: string;
  loginLabel: string;
  provider: string;
  target: TargetKind;
  /** Holdings read and saved in this run; null when not saved (the stored values are kept). */
  count: number | null;
  /** Their total in paise; null when not saved. Shown masked unless the eye is open. */
  totalPaise: number | null;
  saved: boolean;
}

export interface RunSummary {
  runId: string;
  recordDate: string;
  mode: RunMode;
  parentRunId: string | null;
  status: RunStatus;
  startedAt: number;
  finishedAt: number;
  steps: StepView[];
  results: TargetResult[];
  counts: { total: number; done: number; failed: number; skipped: number };
  /** Steps a later "Retry failed only" would run again (every step not done). */
  retryableStepIds: string[];
  /**
   * Logins whose password the next run, retry or full, will not submit: the bank refused them, or
   * the app used the tries it allows itself on a bank that locks after a few (attempts.ts).
   */
  blockedLogins: LoginBlock[];
}

export type NeedsUserKind = 'login' | 'otp' | 'captcha';

/**
 * A login wait on the bank page when the app fills the login (autofill or auto):
 * tap_login: the app just filled the saved login, and the person taps the bank's own Login button
 * (typing anything else the form asks for, such as a picture code, first).
 * finish: a step of the bank's own login (an OTP choice, a "continue here") with nothing to fill.
 * A hand-over login (ProviderAdapter.handsOverAfterFill), where the person does the rest:
 * handover_wait: the app fills when the site shows its sign-in form; any step before it is theirs.
 * handover_filled: the app filled the saved login; they type or tick the rest and tap Login.
 * handover_finish: the page moved on after the fill (an OTP step, or the form shown again empty).
 * handover_not_filled: the app could not fill, so they type the login.
 * solve_puzzle: in auto, after the app's Login tap the site drew its picture puzzle
 * (ProviderAdapter.puzzleShows); the person solves it on the page and the app carries on.
 * Absent in user_types, where the person types the login.
 */
export type LoginHelp = 'tap_login' | 'finish' | 'handover_wait' | 'handover_filled' | 'handover_finish' | 'handover_not_filled' | 'solve_puzzle';

export type RefreshEvent =
  | { type: 'run_started'; at: number; runId: string; recordDate: string; mode: RunMode; parentRunId: string | null; steps: StepView[] }
  | { type: 'step_changed'; at: number; runId: string; step: StepView }
  /** The provider page shown to the user. The engine shows it at run start and never hides it. */
  | { type: 'provider_page'; at: number; runId: string; visible: boolean; origin: string | null }
  | { type: 'login_mode'; at: number; runId: string; stepId: string; loginId: string; requested: LoginMode; used: LoginMode }
  | {
      type: 'needs_user';
      at: number;
      runId: string;
      stepId: string;
      loginId: string;
      /** login: type and tap on the bank page. otp/captcha: answer in the app or on the bank page. */
      kind: NeedsUserKind;
      /** Whether the app prompt is open (false: act on the bank page only). */
      inApp: boolean;
      attempt: number;
      maxAttempts: number;
      /** ms since epoch; drive the countdown from this. */
      deadline: number;
      image?: CapturedImage;
      /**
       * On the bank page only (inApp false): once this is typed there, the app types the rest of the
       * form and taps the bank's button itself, so the person must not tap it (PNB's CAPTCHA when its
       * picture could not be copied into the app).
       */
      appFinishes?: boolean;
      /** login only, outside user_types: what the person does on the bank page. */
      loginHelp?: LoginHelp;
      /** In-app CAPTCHA only: the site replaced its picture, so the last answer was not sent. */
      pictureChanged?: boolean;
      /** In-app OTP only: the prompt offers to send a new code (the page's own control is out of reach). */
      canResend?: boolean;
      /** In-app OTP only: the app just asked the page for a new code (CodeForm.resend). */
      resent?: boolean;
    }
  | { type: 'needs_user_cleared'; at: number; runId: string; stepId: string; outcome: 'answered' | 'page_moved_on' | 'timeout' | 'skipped' | 'cancelled' }
  /**
   * The bank page is locked to the person (true) while the app types a login, CAPTCHA or OTP and
   * waits for the bank to answer its submit, and given back (false) after. Carries no value.
   */
  | { type: 'page_lock'; at: number; runId: string; stepId: string; locked: boolean }
  /** A plain description of what automation just did, for the silent observer view. Never carries a value. */
  | { type: 'action'; at: number; runId: string; stepId: string; description: string }
  | { type: 'login_mode_lowered'; at: number; runId: string; loginId: string; to: LoginMode; raiseBlockedUntil: number }
  | { type: 'holdings_saved'; at: number; runId: string; stepId: string; loginId: string; target: TargetKind; count: number }
  | { type: 'run_finished'; at: number; runId: string; summary: RunSummary }
  /**
   * Diagnostics, for the refresh log (src/lib/diagnostics). Value-free: a page is only its origin
   * and path under the path rule (page-path.ts), never the query, title or content.
   * `page` is null while the page is still loading (the host refused to read it).
   */
  | { type: 'diag_page'; at: number; runId: string; stepId: string; page: string | null; view: View | null; notice: PageNotice | null; loading: boolean }
  /**
   * A wait the engine started (phase start) and how it ended (phase end, `met`). `selector` is the
   * adapter's own code constant for selector and filled waits, null for idle and url waits.
   */
  | {
      type: 'diag_wait';
      at: number;
      runId: string;
      stepId: string;
      waitId: number;
      phase: 'start' | 'end';
      kind: 'idle' | 'url' | 'selector' | 'filled';
      selector: string | null;
      timeoutMs: number;
      met?: boolean;
    }
  /** The fixed code of a host rejection that ended a step (for example NOT_FOUND), never its message. */
  | { type: 'diag_native'; at: number; runId: string; stepId: string; code: string };

export type RefreshEventListener = (event: RefreshEvent) => void;
