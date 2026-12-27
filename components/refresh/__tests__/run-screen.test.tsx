import { vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FakeClock, type RefreshEvent, type StepView } from '@/lib/refresh';
import { TestBankPage } from '@/lib/refresh-ui/testing/test-deps';
import { reduceRunView, type RunView } from '@/lib/refresh-ui/view-state';
import '@/lib/i18n';
import { RunScreen, type RunScreenProps } from '../run-screen';

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

const RUN = 'run-1';
const LOGIN = 'login-1';

const step = (over: Partial<StepView>): StepView => ({
  id: 's-login',
  order: 0,
  kind: 'login',
  status: 'pending',
  errorCode: null,
  loginId: LOGIN,
  loginLabel: 'Example - Holder',
  provider: 'pnb',
  target: null,
  retryOf: null,
  startedAt: null,
  finishedAt: null,
  ...over,
});

function viewOf(events: RefreshEvent[]): RunView {
  let v: RunView | null = null;
  for (const e of events) v = reduceRunView(v, e);
  return v!;
}

const started = (steps: StepView[]): RefreshEvent[] => [
  { type: 'run_started', at: 0, runId: RUN, recordDate: '2026-12-05', mode: 'full', parentRunId: null, steps },
  { type: 'provider_page', at: 0, runId: RUN, visible: true, origin: 'https://bank.example' },
];

const summaryOf = (steps: StepView[], status: 'done' | 'partial' = 'done'): RefreshEvent => ({
  type: 'run_finished',
  at: 9,
  runId: RUN,
  summary: {
    runId: RUN,
    recordDate: '2026-12-05',
    mode: 'full',
    parentRunId: null,
    status,
    startedAt: 0,
    finishedAt: 9,
    steps,
    results: [],
    counts: { total: steps.length, done: steps.filter((x) => x.status === 'done').length, failed: 0, skipped: 0 },
    retryableStepIds: [],
    blockedLogins: [],
  },
});

function show(view: RunView, over: Partial<RunScreenProps> = {}, clock = new FakeClock()) {
  const props: RunScreenProps = {
    view,
    clock,
    BankPage: TestBankPage,
    onAnswer: () => true,
    onSkip: () => undefined,
    vaultLocked: false,
    onHide: vi.fn(),
    onStop: vi.fn(),
    onClose: vi.fn(),
    canRetry: false,
    onRetry: vi.fn(),
    storeFailed: false,
    ...over,
  };
  const r = render(<RunScreen {...props} />);
  return { ...r, props };
}

describe('RunScreen: the bar on top, the shared bank page under it', () => {
  it('shows the login, the step being executed, progress and position, with the page shared', () => {
    const login = step({ status: 'done' });
    const bal = step({ id: 's-bal', order: 1, kind: 'read', target: 'balances', status: 'running' });
    const fd = step({ id: 's-fd', order: 2, kind: 'read', target: 'deposits' });
    show(
      viewOf([
        ...started([login, bal, fd]),
        { type: 'action', at: 2, runId: RUN, stepId: 's-bal', description: 'Click "Account Summary"' },
      ]),
      { providerOf: (id) => (id === LOGIN ? 'PNB' : undefined) },
    );
    const bar = within(screen.getByTestId('run-bar'));
    expect(bar.getByTestId('bar-login')).toHaveTextContent('Example - Holder');
    expect(bar.getByTestId('bar-step')).toHaveTextContent('Click "Account Summary"');
    expect(bar.getByTestId('bar-position')).toHaveTextContent('1 of 3 steps · login 1 of 1');
    // PF draws no provider logo (no image assets were ported): the bar names the login only.
    expect(screen.getByTestId('run-bar').querySelector('img')).toBeNull();
    expect(screen.getByTestId('bank-page-mode')).toHaveTextContent('You can use the page too. The app keeps going while you do.');
    expect(screen.getByTestId('bank-page')).toHaveAttribute('data-interactive', 'true');
    expect(screen.queryByRole('button', { name: 'Take over' })).toBeNull();
  });

  it('Hide and Stop', () => {
    const { props } = show(viewOf(started([step({ status: 'running' })])));
    fireEvent.click(screen.getByRole('button', { name: 'Hide the page. The refresh keeps going.' }));
    expect(props.onHide).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(props.onStop).toHaveBeenCalledTimes(1);
  });

  it('says the page is locked while the app types the login, and shared again after', () => {
    const s = step({ status: 'running' });
    const locked = viewOf([...started([s]), { type: 'page_lock', at: 1, runId: RUN, stepId: s.id, locked: true }]);
    const { rerender, props } = show(locked);
    expect(screen.getByTestId('bar-step')).toHaveTextContent('Typing the login');
    expect(screen.getByTestId('page-locked')).toHaveTextContent('The page is locked for a moment while the app types the login.');
    expect(screen.getByTestId('bank-page-area')).toHaveAttribute('data-locked', 'true');
    // The lock is native (the engine takes it); the screen does not flip the page's own setting.
    expect(screen.getByTestId('bank-page')).toHaveAttribute('data-interactive', 'true');
    const open = reduceRunView(locked, { type: 'page_lock', at: 2, runId: RUN, stepId: s.id, locked: false })!;
    rerender(<RunScreen {...props} view={open} />);
    expect(screen.queryByTestId('page-locked')).toBeNull();
    expect(screen.getByTestId('bank-page-mode')).toHaveTextContent('You can use the page too');
  });

  it('puts the in-app CAPTCHA inside the bar, above the page', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'captcha', inApp: true, attempt: 1, maxAttempts: 3, deadline: clock.now() + 300_000 },
      ]),
      {},
      clock,
    );
    const bar = within(screen.getByTestId('run-bar'));
    expect(bar.getByTestId('bar-step')).toHaveTextContent('Needs you: CAPTCHA');
    expect(bar.getByTestId('code-prompt')).toBeInTheDocument();
    expect(bar.getByLabelText('CAPTCHA')).toBeInTheDocument();
    expect(bar.getByRole('timer')).toHaveTextContent('5:00 left');
    expect(bar.getByText('Try 1 of 3')).toBeInTheDocument();
    // The page stays under the bar, usable.
    expect(screen.getByTestId('bank-page')).toHaveAttribute('data-interactive', 'true');
  });

  it.each(['otp', 'captcha'] as const)('a %s on the bank page: the bar says so with a countdown, the page is usable', (kind) => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind, inApp: false, attempt: 1, maxAttempts: kind === 'otp' ? 1 : 2, deadline: clock.now() + 300_000 },
      ]),
      {},
      clock,
    );
    expect(screen.getByTestId('on-page-prompt')).toHaveTextContent(kind === 'otp' ? "The OTP goes on the provider's page" : "The CAPTCHA goes on the provider's page");
    expect(screen.getByRole('timer')).toHaveTextContent('5:00 left');
    expect(screen.getByTestId('bank-page')).toHaveAttribute('data-interactive', 'true');
    expect(screen.queryByLabelText('CAPTCHA')).toBeNull();
  });

  describe('the code box focus across asks (the prompt unmounts between them)', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    const ask = (attempt: number): RefreshEvent => ({ type: 'needs_user', at: attempt, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'captcha', inApp: true, attempt, maxAttempts: 3, deadline: clock.now() + 300_000 });
    const cleared = (outcome: 'answered' | 'page_moved_on'): RefreshEvent => ({ type: 'needs_user_cleared', at: 5, runId: RUN, stepId: s.id, outcome });

    function screenFor(showKeyboard: import("vitest").Mock) {
      const events: RefreshEvent[] = [...started([s]), ask(1)];
      const r = show(viewOf(events), { showKeyboard }, clock);
      const next = (...more: RefreshEvent[]) => {
        events.push(...more);
        r.rerender(<RunScreen {...r.props} view={viewOf(events)} />);
      };
      return next;
    }

    it('does not take the focus back when the bank page asks again for the same try (a new code asked for there)', () => {
      const showKeyboard = vi.fn();
      const next = screenFor(showKeyboard);
      expect(screen.getByLabelText('CAPTCHA')).toHaveFocus();
      // The person goes to the bank page and asks it for a new CAPTCHA.
      screen.getByLabelText('CAPTCHA').blur();
      next(cleared('page_moved_on'));
      expect(screen.queryByLabelText('CAPTCHA')).toBeNull();
      next(ask(1));
      expect(screen.getByLabelText('CAPTCHA')).not.toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(1);
    });

    it('takes the focus for the next try after a wrong in-app answer', () => {
      const showKeyboard = vi.fn();
      const next = screenFor(showKeyboard);
      fireEvent.change(screen.getByLabelText('CAPTCHA'), { target: { value: 'ABCDE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      next(cleared('answered'), ask(2));
      expect(screen.getByLabelText('CAPTCHA')).toHaveFocus();
      expect(showKeyboard).toHaveBeenCalledTimes(2);
    });

    it('the site replaced the picture after an in-app answer: the new ask says the answer was not sent, takes the focus, and the field reads that line', () => {
      const showKeyboard = vi.fn();
      const next = screenFor(showKeyboard);
      expect(screen.queryByText(/the last answer was not sent/)).toBeNull();
      fireEvent.change(screen.getByLabelText('CAPTCHA'), { target: { value: 'ABCDE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      next(cleared('answered'), { ...ask(1), pictureChanged: true } as RefreshEvent);
      const note = screen.getByText('The site showed a new picture, so the last answer was not sent. Type the new characters.');
      const field = screen.getByLabelText('CAPTCHA');
      expect(field).toHaveFocus();
      expect(field.getAttribute('aria-describedby')).toContain(note.id);
    });
  });

  it('Send a new code: the same OTP ask comes back saying a new code was asked for, its field takes the focus, and a locked page hides the on-page hint of a CAPTCHA (review S3, B1)', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    const onResend = vi.fn();
    const ask = (over: Record<string, unknown>): RefreshEvent => ({ type: 'needs_user', at: 2, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'otp', inApp: true, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000, canResend: true, ...over }) as RefreshEvent;
    const events: RefreshEvent[] = [...started([s]), ask({})];
    const r = show(viewOf(events), { onResend }, clock);
    const btn = screen.getByRole('button', { name: 'Send a new code' });
    btn.focus();
    fireEvent.click(btn);
    expect(onResend).toHaveBeenCalledWith(s.id);
    events.push(ask({ resent: true }));
    r.rerender(<RunScreen {...r.props} view={viewOf(events)} />);
    expect(screen.getByLabelText('OTP').getAttribute('aria-describedby')).toContain(screen.getByText('A new code was asked for. Type it when it arrives.').id);
    expect(screen.getByLabelText('OTP')).toHaveFocus();
    // A CAPTCHA asked with the page locked (Canara: the app typed the user ID and password first).
    events.push({ type: 'page_lock', at: 3, runId: RUN, stepId: s.id, locked: true }, { ...ask({}), kind: 'captcha', canResend: undefined, maxAttempts: 3, at: 4 } as RefreshEvent);
    r.rerender(<RunScreen {...r.props} view={viewOf(events)} />);
    expect(screen.getByLabelText('CAPTCHA')).toBeInTheDocument();
    expect(screen.queryByText("You can also answer on the provider's page.")).toBeNull();
    expect(screen.getByTestId('page-locked')).toHaveTextContent('The page stays locked until you answer the CAPTCHA here.');
  });

  it.each(['otp', 'captcha'] as const)('a %s on the bank page: no app field takes the focus and the keyboard is not opened', (kind) => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    const showKeyboard = vi.fn();
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind, inApp: false, attempt: 1, maxAttempts: 2, deadline: clock.now() + 300_000 },
      ]),
      { showKeyboard },
      clock,
    );
    expect(screen.queryByTestId('code-prompt')).toBeNull();
    expect(screen.queryByLabelText('Or type the OTP')).toBeNull();
    expect(screen.queryByLabelText('CAPTCHA')).toBeNull();
    expect(document.activeElement?.tagName).not.toBe('INPUT');
    expect(showKeyboard).not.toHaveBeenCalled();
  });

  it('PNB\'s CAPTCHA typed on the page: says not to tap Log In, since the app finishes the login', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'captcha', inApp: false, attempt: 1, maxAttempts: 2, deadline: clock.now() + 300_000, appFinishes: true },
      ]),
      {},
      clock,
    );
    expect(screen.getByTestId('on-page-prompt')).toHaveTextContent('Type the CAPTCHA on the page. The app then types your password and taps Log in for you. Do not tap Log in or Refresh yourself, because each tap counts as a login try.');
  });

  it('the HDFC typed login: the bar says to log in on the bank page', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'login', inApp: false, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000 },
      ]),
      {},
      clock,
    );
    expect(screen.getByTestId('bar-step')).toHaveTextContent('Needs you: log in on the page');
    expect(screen.getByTestId('login-prompt')).toHaveTextContent("tap the site's own Login button");
  });

  it('a login the app filled (autofill): the bar says the app filled it, and to tap Login', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'login', inApp: false, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000, loginHelp: 'tap_login' },
      ]),
      {},
      clock,
    );
    const hint = screen.getByTestId('login-prompt');
    // Announced: the hint changes mid-login and the step line says the same for every mode (R2-A6).
    expect(hint.closest('[role="status"]')).toBe(screen.getByTestId('run-hint'));
    expect(hint).toHaveTextContent("The app filled your saved login on the page. Type anything else the page asks for, such as the characters in a picture, then tap the site's own Login button.");
    expect(hint).not.toHaveTextContent('Type your login');
  });

  it('the hint live region stays the same node when the hint changes, and holds no live region of its own (R3-A7, R4-C6)', () => {
    const clock = new FakeClock();
    const s = step({ status: 'running' });
    const { props, rerender } = show(viewOf([...started([s])]), {}, clock);
    const region = screen.getByTestId('run-hint');
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveTextContent('You can use the page too.');
    const waiting = viewOf([
      ...started([s]),
      { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'login', inApp: false, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000, loginHelp: 'tap_login' },
    ]);
    rerender(<RunScreen {...props} view={waiting} />);
    expect(screen.getByTestId('run-hint')).toBe(region);
    expect(region).toHaveTextContent('The app filled your saved login on the page.');
    expect(region.querySelector('[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]')).toBeNull();
  });

  it("a step of the bank's own login with nothing to fill (autofill or auto): the bar says to finish that step", () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'login', inApp: false, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000, loginHelp: 'finish' },
      ]),
      {},
      clock,
    );
    const hint = screen.getByTestId('login-prompt');
    expect(hint).toHaveTextContent('Finish the step the site shows on the page, such as choosing where your OTP goes.');
    expect(hint).not.toHaveTextContent('Type your login');
  });

  it.each([
    ['handover_wait', 'The app fills your saved login when the site shows its login form. If the page asks for something first, such as a tap on its Login button, do that.'],
    ['handover_filled', "The app filled your saved login on the page. The rest is yours: type or tick what the page asks for, such as a CAPTCHA, a date of birth or an OTP, and tap the site's own buttons. The app fills nothing more."],
    ['handover_finish', 'Finish the step the site shows on the page, such as typing an OTP or closing a notice. If its login form is empty again, type your login there.'],
    ['handover_not_filled', 'The app could not fill your saved login. Type it on the page and finish the login there.'],
    // Fully automatic: the site drew its picture puzzle after the app's Login tap (pf-icici-full-auto).
    ['solve_puzzle', 'The site is showing a picture puzzle. Solve it on the page. The app taps nothing meanwhile and carries on once the site moves past it.'],
  ] as const)('a hand-over login (%s): its own hint, in the one status region', (loginHelp, text) => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'login', inApp: false, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000, loginHelp },
      ]),
      {},
      clock,
    );
    const hint = screen.getByTestId('login-prompt');
    expect(hint.closest('[role="status"]')).toBe(screen.getByTestId('run-hint'));
    expect(hint).toHaveTextContent(text);
    // The bar line says what the page needs: a puzzle is solved there, not a login typed.
    expect(screen.getByTestId('bar-step')).toHaveTextContent(loginHelp === 'solve_puzzle' ? 'Needs you: solve the puzzle on the page' : 'Needs you: log in on the page');
  });

  it('a hand-over login typed under the lock: the step line says the app is typing, not "Needs you"', () => {
    const clock = new FakeClock();
    const s = step({ status: 'needs_user' });
    show(
      viewOf([
        ...started([s]),
        { type: 'needs_user', at: 1, runId: RUN, stepId: s.id, loginId: LOGIN, kind: 'login', inApp: false, attempt: 1, maxAttempts: 1, deadline: clock.now() + 300_000, loginHelp: 'handover_wait' },
        { type: 'page_lock', at: 2, runId: RUN, stepId: s.id, locked: true },
      ]),
      {},
      clock,
    );
    expect(screen.getByTestId('bar-step')).not.toHaveTextContent('Needs you');
    expect(screen.getByTestId('bar-step')).toHaveTextContent('Typing the login');
    expect(screen.getByTestId('page-locked')).toHaveTextContent('The page is locked for a moment while the app types the login.');
  });

  it('Steps opens the per-login cards as a drawer above the page, and closes it again', () => {
    const odd = step({ id: 's-x', order: 1, kind: 'fd_detail' as never, target: null });
    show(viewOf(started([step({ status: 'running' }), odd])), { providerOf: (id) => (id === LOGIN ? 'PNB' : undefined) });
    expect(screen.queryByTestId('steps-drawer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    const drawer = screen.getByTestId('steps-drawer');
    // The drawer comes before the page, so the page box only shrinks.
    expect(drawer.compareDocumentPosition(screen.getByTestId('bank-page-area')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('step-s-x')).toHaveTextContent('Read');
    expect(screen.getByTestId('step-s-x')).not.toHaveTextContent('FDs');
    expect(screen.getByRole('button', { name: 'Steps' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    expect(screen.queryByTestId('steps-drawer')).toBeNull();
  });

  it.each([
    ['before it ran', 'skipped'],
    ['partway', 'done'],
  ] as const)('a login stopped by the person %s shows as stopped with a neutral badge', (_when, loginStatus) => {
    const a = step({ status: loginStatus, errorCode: loginStatus === 'done' ? null : 'cancelled' });
    const b = step({ id: 's-bal', order: 1, kind: 'read', target: 'balances', status: 'skipped', errorCode: 'cancelled' });
    show(viewOf([...started([a, b])]));
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    const badge = screen.getByTestId('row-badge');
    expect(badge).toHaveTextContent('Stopped');
    expect(badge).toHaveAttribute('data-status', 'cancelled');
    expect(badge.className).not.toMatch(/destructive/);
  });

  it('the vault locking during the run puts a line under the bar', () => {
    show(viewOf(started([step({ status: 'running' })])), { vaultLocked: true });
    const line = screen.getByTestId('vault-locked-run');
    expect(line).toHaveTextContent('The vault locked during this refresh.');
    expect(screen.getByTestId('run-bar').compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('RunScreen once the run is over', () => {
  it('shows the typing part under the summary, and not while the run goes', () => {
    const s = step({ status: 'done' });
    const typing = <p data-testid="after-summary">typing part</p>;
    const running = show(viewOf(started([step({ status: 'running' })])), { afterSummary: typing });
    expect(screen.queryByTestId('after-summary')).toBeNull();
    running.unmount();
    show(viewOf([...started([s]), summaryOf([s])]), { afterSummary: typing });
    expect(screen.getByTestId('summary')).toBeInTheDocument();
    expect(screen.getByTestId('after-summary')).toBeInTheDocument();
  });

  it('the summary replaces the page; Show bank page brings it back, usable, with Back to summary', () => {
    const s = step({ status: 'done' });
    const { props } = show(viewOf([...started([s]), summaryOf([s])]), { canRetry: true });
    expect(screen.getByTestId('summary')).toBeInTheDocument();
    expect(screen.queryByTestId('bank-page')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed only' }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Show the page' }));
    expect(screen.getByTestId('bank-page')).toHaveAttribute('data-interactive', 'true');
    expect(screen.getByTestId('bank-page-mode')).toHaveTextContent('The app has stopped. The page is yours now.');
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to summary' }));
    expect(screen.getByTestId('summary')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('after a security stop the page comes first under a red bar; Summary shows the summary', () => {
    const s = step({ status: 'failed', errorCode: 'security_prompt' });
    show(viewOf([...started([s]), { type: 'step_changed', at: 2, runId: RUN, step: s }, summaryOf([s], 'partial')]));
    expect(screen.getByTestId('bar-step')).toHaveTextContent('Example - Holder showed a security prompt');
    expect(screen.getByTestId('run-bar').className).toMatch(/destructive/);
    expect(screen.getByTestId('security-stop')).toHaveTextContent('The app clicked nothing and stopped the refresh.');
    expect(screen.getByTestId('bank-page')).toHaveAttribute('data-interactive', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Summary' }));
    expect(screen.getByTestId('summary')).toBeInTheDocument();
    expect(screen.getByTestId('security-alert')).toHaveTextContent('The app clicked nothing');
  });
});
