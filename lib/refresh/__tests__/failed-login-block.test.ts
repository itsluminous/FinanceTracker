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
  it('blocks after any failed login, whatever the code', () => {
    for (const code of ['login_rejected', 'login_timeout', 'otp_timeout', 'layout_changed', 'security_prompt', 'provider_maintenance', 'credentials_unreadable', 'credentials_missing', null] as const) {
      expect(failedLoginBlock(LOGIN, null, [step('failed', code), step('done')])).toBe(true);
    }
  });

  it('does not block after a cancelled run, a locked vault or a provider with no reader', () => {
    for (const code of ['cancelled', 'vault_locked', 'no_adapter'] as const) {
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
    expect(failedLoginBlock(LOGIN, settledAt(failed), [step('failed', 'login_timeout'), failed])).toBe(true);
  });

  it('only this login\'s steps count, and pending or other skipped steps are passed over', () => {
    expect(failedLoginBlock(LOGIN, null, [step('failed', 'login_rejected', 'login-2'), step('done')])).toBe(false);
    expect(failedLoginBlock(LOGIN, null, [step('pending'), step('skipped', 'login_failed'), step('failed', 'login_timeout')])).toBe(true);
    expect(failedLoginBlock(LOGIN, null, [])).toBe(false);
  });
});
