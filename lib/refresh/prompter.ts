import type { CapturedImage, HoldingRead, TargetKind } from './types';

export interface PromptRequest {
  runId: string;
  stepId: string;
  loginId: string;
  kind: 'otp' | 'captcha';
  /** 1-based. */
  attempt: number;
  maxAttempts: number;
  /** ms since epoch; the whole window, shared by every attempt in it. */
  deadline: number;
  /** The bank's CAPTCHA image, cropped from the page. */
  image?: CapturedImage;
  /** OTP only: the page has a control to send a new code that the person cannot reach (CodeForm.resend). */
  canResend?: boolean;
}

/**
 * The person asked for a new code (an OTP prompt with canResend): the prompter rejects the open
 * request with this, and the engine taps the page's resend control and asks again. Not a skip.
 */
export class ResendRequested extends Error {
  constructor() {
    super('Resend requested');
    this.name = 'ResendRequested';
  }
}

/**
 * Gets an OTP or CAPTCHA answer from the user. The UI resolves it from the
 * in-app input (PersonalFinance reads no SMS). It must
 * reject when `signal` aborts (timeout, page moved on, cancel) and close the
 * prompt.
 */
export interface UserPrompter {
  request(req: PromptRequest, signal: AbortSignal): Promise<string>;
}

/** One target's holdings, saved as soon as that read finishes, so a later failure cannot lose it. */
export interface HoldingsSave {
  runId: string;
  /** YYYY-MM-DD, the run's day: the values are saved for it. */
  recordDate: string;
  loginId: string;
  /** The login's member. The sink refuses any member but the signed-in person's own. */
  memberId: string;
  /** The provider id, for the holding labels. */
  provider: string;
  target: TargetKind;
  /** Every holding of the target the read found; may be empty (no FDs). */
  holdings: HoldingRead[];
}

/** Why a sink did not save, as stored on the read step (refresh.error.<code>). */
export const SAVE_ERROR_CODES = [
  /** No answer, or an error without a known cause: the save may or may not have landed. */
  'save_failed',
  /** The login reads for a member that is not the signed-in person's own: nothing was sent. */
  'save_not_own',
  /** The database refused the save (or the run or login is not the caller's); nothing was written. */
  'save_refused',
] as const;
export type SaveErrorCode = (typeof SAVE_ERROR_CODES)[number];

/**
 * A sink's refusal with a reason the engine stores on the read step.
 * It carries a code only, never the database's message, so no account number
 * or other detail reaches refresh_steps. Any other error is stored as save_failed.
 */
export class SaveError extends Error {
  constructor(readonly code: SaveErrorCode) {
    if (!(SAVE_ERROR_CODES as readonly string[]).includes(code)) throw new TypeError(`not a save error code: ${String(code)}`);
    super(code);
    this.name = 'SaveError';
  }
}

/**
 * Persists one target's holdings as soon as its read finishes. In the app it is
 * SupabaseResultSink (holdings, then that day's values through lib/db/refresh.ts). Throw SaveError to say why a save failed.
 */
export interface ResultSink {
  saveHoldings(save: HoldingsSave, signal?: AbortSignal): Promise<void>;
}

export class MemoryResultSink implements ResultSink {
  readonly saves: HoldingsSave[] = [];
  async saveHoldings(save: HoldingsSave): Promise<void> {
    this.saves.push({ ...save, holdings: save.holdings.map((h) => ({ ...h })) });
  }
}
