/** failedLoginBlock (attempts.ts): which login steps in the history keep a login skipped. */
import { failedLoginBlock } from '../attempts';
import type { LoginPolicy, RefreshStep } from '../storage';
import type { ErrorCode } from '../types';

const LOGIN = 'login-1';
let seq = 0;
/** One login step, newest first in the arrays below, as loginStepHistory returns them. */
function step(status: RefreshStep['status'], errorCode: ErrorCode | null = null, loginId = LOGIN): RefreshStep {
  seq += 1;
  return { id: `st-${seq}`, runId: `run-${seq}`, order: 0, loginId, target: null, kind: 'login', status, errorCode, retryOf: null, startedAt: seq, finishedAt: seq };
}
const settledAt = (s: RefreshStep): LoginPolicy => ({
  loginId: LOGIN,
  modeCap: null,
  raiseBlockedUntil: null,
  lastSecurityPromptAt: null,
  loginAttempts: { refusedSubmits: 0, stepIds: [], settledStepId: s.id, refusedWith: null },
});

describe('failedLoginBlock', () => {
  // kupraki, 26 Dec 2026: only a login the bank may have counted blocks the next run.
  it('blocks after a refusal, an OTP failure, a security prompt, a login sent with no answer, or a failure with no code', () => {
    for (const code of ['login_rejected', 'captcha_wrong', 'locked', 'otp_timeout', 'otp_wrong', 'security_prompt', 'login_unconfirmed', 'login_blocked', null] as const) {
      expect(failedLoginBlock(LOGIN, null, [step('failed', code), step('done')])).toBe(true);
    }
  });

  it('does not block after the other codes: a stop before any credential was sent, a cancelled run, a field the vault could not give (the engine records an unclear stop after a send as login_unconfirmed)', () => {
    for (const code of ['cancelled', 'vault_locked', 'no_adapter', 'layout_changed', 'login_timeout', 'provider_maintenance', 'session_open', 'page_dialog', 'page_not_loaded', 'host_error', 'unexpected_origin', 'credentials_unreadable', 'credentials_missing', 'captcha_timeout', 'captcha_changed', 'user_skipped'] as const) {
      expect(failedLoginBlock(LOGIN, null, [step('failed', code), step('done')])).toBe(false);
    }
  });

  it('a login done since the failure ends the block', () => {
    expect(failedLoginBlock(LOGIN, null, [step('done'), step('failed', 'login_rejected')])).toBe(false);
  });

  it('a run that skipped the blocked login keeps it blocked, also when the failure is older', () => {
    expect(failedLoginBlock(LOGIN, null, [step('skipped', 'login_blocked')])).toBe(true);
  });

  it('the step the person cleared at ends the block', () => {
    const failed = step('failed', 'login_rejected');
    expect(failedLoginBlock(LOGIN, settledAt(failed), [failed])).toBe(false);
    expect(failedLoginBlock(LOGIN, settledAt(failed), [step('failed', 'login_unconfirmed'), failed])).toBe(true);
  });

  it('only this login\'s steps count, and pending or other skipped steps are passed over', () => {
    expect(failedLoginBlock(LOGIN, null, [step('failed', 'login_rejected', 'login-2'), step('done')])).toBe(false);
    expect(failedLoginBlock(LOGIN, null, [step('pending'), step('skipped', 'login_failed'), step('failed', 'login_unconfirmed')])).toBe(true);
    expect(failedLoginBlock(LOGIN, null, [])).toBe(false);
  });
});
