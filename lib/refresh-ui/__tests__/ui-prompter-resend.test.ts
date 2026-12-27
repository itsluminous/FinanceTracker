import { ResendRequested, type PromptRequest } from '@/lib/refresh';
import { UiPrompter } from '../ui-prompter';

const req = (over: Partial<PromptRequest> = {}): PromptRequest => ({ runId: 'r', stepId: 's1', loginId: 'l1', kind: 'otp', attempt: 1, maxAttempts: 1, deadline: 1, ...over });

describe('UiPrompter.resend (Groww, kupraki 2026-12-26)', () => {
  it('rejects the open OTP request that offered a new code with ResendRequested', async () => {
    const p = new UiPrompter();
    const pending = p.request(req({ canResend: true }), new AbortController().signal);
    expect(p.resend('s1')).toBe(true);
    await expect(pending).rejects.toBeInstanceOf(ResendRequested);
    expect(p.current()).toBeNull();
  });

  it('does nothing for a request that did not offer it, or for another step', async () => {
    const p = new UiPrompter();
    const pending = p.request(req(), new AbortController().signal);
    expect(p.resend('s1')).toBe(false);
    expect(p.resend('other')).toBe(false);
    expect(p.current()).not.toBeNull();
    expect(p.answer('s1', '123456')).toBe(true);
    await expect(pending).resolves.toBe('123456');
  });
});
