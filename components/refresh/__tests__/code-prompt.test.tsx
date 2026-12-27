import { vi } from 'vitest';
import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { setAppCovered } from '@/lib/app-lock/lock-cover';
import { FakeClock } from '@/lib/refresh';
import type { PromptView } from '@/lib/refresh-ui/view-state';
import '@/lib/i18n';
import { captchaSrc, CodePrompt, formatRemaining, newFocusMemory } from '../code-prompt';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function otp(clock: FakeClock, over: Partial<PromptView> = {}): PromptView {
  return { stepId: 's1', loginId: 'l1', kind: 'otp', inApp: true, attempt: 1, maxAttempts: 1, deadline: clock.now() + 5 * 60 * 1000, ...over };
}

const advance = async (clock: FakeClock, ms: number) => {
  await act(async () => {
    clock.advance(ms);
    await Promise.resolve();
  });
};

const input = () => screen.getByLabelText('OTP') as HTMLInputElement;
const submitBtn = () => screen.getByRole('button', { name: 'Submit OTP' });

beforeAll(() => {
  // i18next debug logging is on in src/lib/i18n.ts; keep test output quiet.
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('formatRemaining', () => {
  it('formats minutes and seconds and never goes below zero', () => {
    expect(formatRemaining(5 * 60 * 1000)).toBe('5:00');
    expect(formatRemaining(61_001)).toBe('1:02');
    expect(formatRemaining(-5)).toBe('0:00');
  });
});

describe('captchaSrc', () => {
  it('accepts a small PNG or JPEG only', () => {
    expect(captchaSrc({ mime: 'image/png', base64: PNG })).toBe(`data:image/png;base64,${PNG}`);
    expect(captchaSrc({ mime: 'image/svg+xml' as never, base64: PNG })).toBeNull();
    expect(captchaSrc({ mime: 'image/png', base64: 'abc"><script>' })).toBeNull();
    expect(captchaSrc({ mime: 'image/png', base64: 'A'.repeat(800_000) })).toBeNull();
    expect(captchaSrc(undefined)).toBeNull();
  });
});

describe('CodePrompt', () => {
  it('focuses the field when the prompt opens, and opens the keyboard once', () => {
    const clock = new FakeClock();
    const showKeyboard = vi.fn();
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />);
    expect(input()).toHaveFocus();
    expect(showKeyboard).toHaveBeenCalledTimes(1);
  });

  it('focuses again when a new prompt replaces a submitted one (a wrong OTP), not on re-renders of the same one', () => {
    const clock = new FakeClock();
    const showKeyboard = vi.fn();
    const p = otp(clock, { maxAttempts: 3 });
    const ui = (pr: PromptView) => <CodePrompt prompt={pr} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />;
    const { rerender } = render(ui(p));
    // The person moves away (for example to the Skip button): the same prompt never takes it back.
    input().blur();
    rerender(ui(p));
    expect(input()).not.toHaveFocus();
    fireEvent.change(input(), { target: { value: '482913' } });
    fireEvent.click(submitBtn());
    expect(input()).toBeDisabled();
    rerender(ui({ ...p, attempt: 2 }));
    expect(input()).not.toBeDisabled();
    expect(input()).toHaveFocus();
    expect(showKeyboard).toHaveBeenCalledTimes(2);
  });

  it('leaves the focus where it is when the bank page asks again for the same attempt (a new code asked for there)', () => {
    const clock = new FakeClock();
    const showKeyboard = vi.fn();
    const p = otp(clock);
    const ui = (pr: PromptView) => <CodePrompt prompt={pr} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />;
    const { rerender } = render(ui(p));
    // The person goes to the bank page and taps its "send a new OTP" link; the engine asks again.
    input().blur();
    rerender(ui({ ...p }));
    expect(input()).not.toHaveFocus();
    expect(showKeyboard).toHaveBeenCalledTimes(1);
  });

  it('focuses again when the engine asks again after a repeated in-app answer', () => {
    const clock = new FakeClock();
    const showKeyboard = vi.fn();
    const p = otp(clock);
    const ui = (pr: PromptView) => <CodePrompt prompt={pr} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />;
    const { rerender } = render(ui(p));
    fireEvent.change(input(), { target: { value: '482913' } });
    fireEvent.click(submitBtn());
    rerender(ui({ ...p }));
    expect(input()).toHaveFocus();
    expect(showKeyboard).toHaveBeenCalledTimes(2);
  });

  describe('while the app is in the background', () => {
    let state: DocumentVisibilityState = 'visible';
    beforeEach(() => {
      state = 'visible';
      vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    });
    afterEach(() => vi.restoreAllMocks());

    it('waits until the app is in view again, then focuses and opens the keyboard', () => {
      const clock = new FakeClock();
      const showKeyboard = vi.fn();
      state = 'hidden';
      render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />);
      expect(input()).not.toHaveFocus();
      expect(showKeyboard).not.toHaveBeenCalled();
      act(() => {
        state = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(input()).toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(1);
    });

    it('asks for the keyboard again when the app comes back with the field still focused', () => {
      const clock = new FakeClock();
      const showKeyboard = vi.fn();
      render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />);
      expect(showKeyboard).toHaveBeenCalledTimes(1);
      const flip = (to: DocumentVisibilityState) =>
        act(() => {
          state = to;
          document.dispatchEvent(new Event('visibilitychange'));
        });
      flip('hidden');
      flip('visible');
      expect(input()).toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(2);
      // The first ask takes the input focus; the ask on return leaves it where the native side has it.
      expect(showKeyboard.mock.calls).toEqual([[{ takeFocus: true }], [{ takeFocus: false }]]);
    });

    it('does not take the focus back on return when the person had moved it away before leaving', () => {
      const clock = new FakeClock();
      const showKeyboard = vi.fn();
      render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />);
      input().blur();
      const flip = (to: DocumentVisibilityState) =>
        act(() => {
          state = to;
          document.dispatchEvent(new Event('visibilitychange'));
        });
      flip('hidden');
      flip('visible');
      expect(input()).not.toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(1);
    });
  });

  describe('with the app lock', () => {
    afterEach(() => setAppCovered(false));

    it('does not focus when the cover comes up in the same commit as the prompt', () => {
      const clock = new FakeClock();
      const showKeyboard = vi.fn();
      function CoverNow() {
        React.useLayoutEffect(() => setAppCovered(true), []);
        return null;
      }
      render(
        <>
          <CoverNow />
          <CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />
        </>,
      );
      expect(input()).not.toHaveFocus();
      expect(showKeyboard).not.toHaveBeenCalled();
      act(() => setAppCovered(false));
      expect(input()).toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(1);
    });

    it('focuses again after a cover that came up while the field had the focus', () => {
      const clock = new FakeClock();
      const showKeyboard = vi.fn();
      render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} showKeyboard={showKeyboard} />);
      expect(input()).toHaveFocus();
      act(() => setAppCovered(true));
      // The lock screen takes the focus away (inert, in the app).
      input().blur();
      act(() => setAppCovered(false));
      expect(input()).toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(2);
    });
  });

  it('does not scroll to focus the field', () => {
    const clock = new FakeClock();
    const spy = vi.spyOn(HTMLElement.prototype, 'focus');
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    expect(spy).toHaveBeenCalledWith({ preventScroll: true });
    spy.mockRestore();
  });

  it('counts down on the injected clock', async () => {
    const clock = new FakeClock();
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    expect(screen.getByRole('timer')).toHaveTextContent('5:00 left of 5:00');
    await advance(clock, 28_000);
    expect(screen.getByRole('timer')).toHaveTextContent('4:32 left of 5:00');
  });

  it('never submits on Enter, even with a complete code', () => {
    const clock = new FakeClock();
    const onSubmit = vi.fn(() => true);
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} />);
    fireEvent.change(input(), { target: { value: '482' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    fireEvent.submit(input().form!);
    fireEvent.change(input(), { target: { value: '482913' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    fireEvent.submit(input().form!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps Submit disabled until the code is complete, sends once, and clears the field', () => {
    const clock = new FakeClock();
    const onSubmit = vi.fn(() => true);
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} />);
    fireEvent.change(input(), { target: { value: '48a2' } });
    expect(input().value).toBe('482');
    expect(submitBtn()).toBeDisabled();
    fireEvent.change(input(), { target: { value: '482913' } });
    fireEvent.click(submitBtn());
    fireEvent.click(submitBtn());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('s1', '482913');
    expect(input().value).toBe('');
  });

  it('starts empty and usable again on a new prompt for the same step', () => {
    const clock = new FakeClock();
    const onSubmit = vi.fn(() => true);
    const p = otp(clock, { kind: 'captcha', maxAttempts: 3, image: { mime: 'image/png', base64: PNG } });
    const { rerender } = render(<CodePrompt prompt={p} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} />);
    const cap = () => screen.getByLabelText('CAPTCHA') as HTMLInputElement;
    expect(screen.getByRole('img', { name: "CAPTCHA picture from the provider's page" })).toHaveAttribute('src', `data:image/png;base64,${PNG}`);
    fireEvent.change(cap(), { target: { value: 'x7Kq' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(cap()).toBeDisabled();
    rerender(<CodePrompt prompt={{ ...p, attempt: 2 }} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} />);
    expect(cap()).not.toBeDisabled();
    expect(cap().value).toBe('');
    expect(screen.getByText('Try 2 of 3')).toBeInTheDocument();
  });

  it('takes a CAPTCHA of 2 characters (Protean showed one on 2026-12-26), but not 1', () => {
    const clock = new FakeClock();
    const onSubmit = vi.fn(() => true);
    render(<CodePrompt prompt={otp(clock, { kind: 'captcha', maxAttempts: 3, image: { mime: 'image/png', base64: PNG } })} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} />);
    const cap = () => screen.getByLabelText('CAPTCHA') as HTMLInputElement;
    const submit = () => screen.getByRole('button', { name: 'Submit' });
    fireEvent.change(cap(), { target: { value: '7' } });
    expect(submit()).toBeDisabled();
    fireEvent.change(cap(), { target: { value: '7k' } });
    expect(submit()).not.toBeDisabled();
    fireEvent.click(submit());
    expect(onSubmit).toHaveBeenCalledWith('s1', '7k');
  });

  it('says the last answer was not sent when the site replaced the CAPTCHA picture, and reads it with the field', () => {
    const clock = new FakeClock();
    render(<CodePrompt prompt={otp(clock, { kind: 'captcha', maxAttempts: 3, image: { mime: 'image/png', base64: PNG }, pictureChanged: true })} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    const note = screen.getByText('The site showed a new picture, so the last answer was not sent. Type the new characters.');
    expect((screen.getByLabelText('CAPTCHA') as HTMLInputElement).getAttribute('aria-describedby')).toContain(note.id);
  });

  it('shows no such line on a first ask', () => {
    const clock = new FakeClock();
    render(<CodePrompt prompt={otp(clock, { kind: 'captcha', maxAttempts: 3, image: { mime: 'image/png', base64: PNG } })} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    expect(screen.queryByText(/the last answer was not sent/)).toBeNull();
  });

  it('shows the try limit the engine sends, not a fixed count (PNB allows 2)', () => {
    const clock = new FakeClock(0);
    render(<CodePrompt prompt={otp(clock, { kind: 'captcha', attempt: 2, maxAttempts: 2, image: { mime: 'image/png', base64: PNG } })} providerName="PNB - User3" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    expect(screen.getByText('Try 2 of 2')).toBeInTheDocument();
  });

  it('re-enables when the engine no longer has the prompt open', () => {
    const clock = new FakeClock();
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => false} onSkip={() => undefined} />);
    fireEvent.change(input(), { target: { value: '482913' } });
    fireEvent.click(submitBtn());
    expect(input()).not.toBeDisabled();
    // Not accepted, so what was typed stays for another tap.
    expect(input().value).toBe('482913');
  });

  it('disables entry once the time is up', async () => {
    const clock = new FakeClock();
    const onSubmit = vi.fn(() => true);
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} />);
    fireEvent.change(input(), { target: { value: '482913' } });
    await advance(clock, 5 * 60 * 1000);
    expect(submitBtn()).toBeDisabled();
    fireEvent.click(submitBtn());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // PF does not port the SMS reader (pf-refresh DECISIONS): the person types the code.
  it('offers the one-time-code keyboard and no SMS line, and skips on request', () => {
    const clock = new FakeClock();
    const onSkip = vi.fn();
    render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={onSkip} />);
    expect(screen.queryByTestId('sms-status')).toBeNull();
    expect(input()).toHaveAttribute('autocomplete', 'one-time-code');
    expect(input()).toHaveAttribute('inputmode', 'numeric');
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onSkip).toHaveBeenCalledWith('s1');
  });

  it('writes the code to no console and no storage', () => {
    const clock = new FakeClock();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { unmount } = render(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    fireEvent.change(input(), { target: { value: '908172' } });
    fireEvent.click(submitBtn());
    unmount();
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain('908172');
    expect(JSON.stringify(setItem.mock.calls)).not.toContain('908172');
    spies.forEach((s) => s.mockRestore());
    setItem.mockRestore();
  });
});

describe('CodePrompt: Send a new code (Groww, kupraki 2026-12-26)', () => {
  it('shows "Send a new code" only on an OTP prompt that offers it, and asks for one with the step id', () => {
    const clock = new FakeClock();
    const onResend = vi.fn();
    const { rerender } = render(<CodePrompt prompt={otp(clock, { canResend: true })} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} onResend={onResend} />);
    const btn = screen.getByRole('button', { name: 'Send a new code' });
    expect(btn.getAttribute('type')).toBe('button');
    fireEvent.click(btn);
    expect(onResend).toHaveBeenCalledWith('s1');
    // Not offered: no button.
    rerender(<CodePrompt prompt={otp(clock)} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} onResend={onResend} />);
    expect(screen.queryByRole('button', { name: 'Send a new code' })).toBeNull();
    // A CAPTCHA never shows it, even if the flag were set.
    rerender(<CodePrompt prompt={otp(clock, { kind: 'captcha', canResend: true, image: { mime: 'image/png', base64: PNG, width: 1, height: 1 } })} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} onResend={onResend} />);
    expect(screen.queryByRole('button', { name: 'Send a new code' })).toBeNull();
  });

  it('a tap turns the button off until the next prompt, and the ask after it says a new code was asked for, read with the field (review S3)', () => {
    const clock = new FakeClock();
    const onResend = vi.fn();
    const mem = { current: newFocusMemory() };
    const { rerender } = render(<CodePrompt prompt={otp(clock, { canResend: true })} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} onResend={onResend} focusMemory={mem} />);
    const btn = screen.getByRole('button', { name: 'Send a new code' }) as HTMLButtonElement;
    // A tap moves the focus to the button.
    btn.focus();
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onResend).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);
    expect(screen.queryByText('A new code was asked for. Type it when it arrives.')).toBeNull();
    // The same ask again (not a try), with the line, the field focused again, and the button back on.
    rerender(<CodePrompt prompt={otp(clock, { canResend: true, resent: true })} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} onResend={onResend} focusMemory={mem} />);
    const line = screen.getByText('A new code was asked for. Type it when it arrives.');
    expect(line.textContent).toBe('A new code was asked for. Type it when it arrives.');
    expect(input().getAttribute('aria-describedby')).toContain(line.id);
    expect(document.activeElement).toBe(input());
    expect((screen.getByRole('button', { name: 'Send a new code' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a CAPTCHA asked while the bank page is locked says nothing about answering on the page', () => {
    const clock = new FakeClock();
    const captcha = otp(clock, { kind: 'captcha', image: { mime: 'image/png', base64: PNG, width: 1, height: 1 } });
    const { rerender } = render(<CodePrompt prompt={captcha} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} />);
    expect(screen.queryByText("You can also answer on the provider's page.")).not.toBeNull();
    rerender(<CodePrompt prompt={captcha} providerName="Bank A" clock={clock} onSubmit={() => true} onSkip={() => undefined} pageLocked />);
    expect(screen.queryByText("You can also answer on the provider's page.")).toBeNull();
  });

  it('Enter in the OTP field neither submits nor asks a new code', () => {
    const clock = new FakeClock();
    const onResend = vi.fn();
    const onSubmit = vi.fn(() => true);
    render(<CodePrompt prompt={otp(clock, { canResend: true })} providerName="Bank A" clock={clock} onSubmit={onSubmit} onSkip={() => undefined} onResend={onResend} />);
    fireEvent.change(input(), { target: { value: '123456' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onResend).not.toHaveBeenCalled();
  });
});
