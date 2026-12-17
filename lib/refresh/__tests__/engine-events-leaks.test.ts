import type { RefreshEvent } from '../events';
import { blockNetwork } from '../testing/network-guard';
import { rig } from '../testing/rig';
import { exampleLogin, SENTINEL } from '../testing/scenario';

blockNetwork();

const D = 'https://bank.example';

describe('RefreshEngine: events for the silent-observer Refresh dialog', () => {
  it('emits a stream that drives the stepper, the prompts and the end summary', async () => {
    const r = rig({ answers: [{ value: SENTINEL.captcha }, { value: SENTINEL.otp }] });
    const summary = await r.run();
    const types = r.events.map((e) => e.type);

    expect(types[0]).toBe('run_started');
    expect(types[types.length - 1]).toBe('run_finished');
    const started = r.events[0] as Extract<RefreshEvent, { type: 'run_started' }>;
    expect(started.steps.map((s) => `${s.kind}:${s.target ?? '-'}:${s.status}`)).toEqual([
      'login:-:pending',
      'read:balances:pending',
      'read:deposits:pending',
    ]);
    expect(started.steps[0].loginLabel).toBe('Example - Ravi');

    // The bank page is shown at the start and never hidden.
    expect(r.events.filter((e) => e.type === 'provider_page')).toEqual([expect.objectContaining({ visible: true })]);
    expect(r.host.log.filter((a) => a.op === 'setVisible')).toEqual([{ op: 'setVisible', visible: true }]);

    // What automation did, in plain words, for the user watching.
    const actions = r.events.filter((e): e is Extract<RefreshEvent, { type: 'action' }> => e.type === 'action').map((e) => e.description);
    expect(actions).toEqual([
      'Open Example Bank login page',
      'Fill username',
      'Fill password',
      'Submit login',
      'Fill CAPTCHA',
      'Submit CAPTCHA',
      'Fill OTP',
      'Submit OTP',
      'Click "Accounts"',
      'Click "Deposits"',
    ]);

    const asks = r.events.filter((e) => e.type === 'needs_user');
    expect(asks).toEqual([
      expect.objectContaining({ kind: 'captcha', inApp: true, image: expect.objectContaining({ mime: 'image/png' }) }),
      expect.objectContaining({ kind: 'otp', inApp: true }),
    ]);
    // A saved target names only its count: no amount, ref or label rides on the event.
    expect(r.events.filter((e) => e.type === 'holdings_saved')).toEqual([
      expect.objectContaining({ target: 'balances', count: 2 }),
      expect.objectContaining({ target: 'deposits', count: 3 }),
    ]);
    for (const e of r.events.filter((x) => x.type === 'holdings_saved')) expect(Object.keys(e).sort()).toEqual(['at', 'count', 'loginId', 'runId', 'stepId', 'target', 'type']);

    expect(summary.counts).toEqual({ total: 3, done: 3, failed: 0, skipped: 0 });
    expect(summary.retryableStepIds).toEqual([]);
    expect(summary.results).toEqual([
      expect.objectContaining({ target: 'balances', count: 2, totalPaise: 12095678, saved: true }),
      expect.objectContaining({ target: 'deposits', count: 3, totalPaise: 17500000, saved: true }),
    ]);
    expect((r.events[r.events.length - 1] as Extract<RefreshEvent, { type: 'run_finished' }>).summary).toEqual(summary);
  });

  it('keeps going when the UI listener throws', async () => {
    const r = rig({ scenario: { captcha: false, otp: false } });
    const summary = await r.run({
      onEvent: () => {
        throw new Error('UI bug');
      },
    });
    expect(summary.status).toBe('done');
  });
});

describe('RefreshEngine: no secret reaches events, storage, results, errors or the console', () => {
  it('holds across successful, wrong-code, timeout and security-prompt runs', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const blobs: string[] = [];
    const scenarios = [
      rig({ answers: [{ value: SENTINEL.captcha }, { value: SENTINEL.otp }] }),
      rig({ answers: [{ value: SENTINEL.captcha }, { value: `${SENTINEL.otp}9` }] }),
      rig({ answers: [{ value: `${SENTINEL.captcha}X` }, { value: SENTINEL.captcha }, { never: true }] }),
      rig({ scenario: { layout: 'mobile' }, answers: [{ value: SENTINEL.captcha }, { value: SENTINEL.otp }] }),
      rig({ scenario: { captcha: false, otp: false, landing: '/app/welcome' } }),
      rig({ scenario: { captcha: false, otp: false }, logins: [exampleLogin('login-1', { loginMode: 'autofill' })] }),
    ];
    for (const r of scenarios) {
      void r.clock.sleep(30_000).then(() => {
        if (r.host.currentUrl === `${D}/login`) r.host.userNavigate(`${D}/app/home`);
      });
      let caught: unknown = null;
      const summary = await r.run().catch((e) => {
        caught = e;
        return null;
      });
      blobs.push(
        JSON.stringify(r.events),
        r.store.dump(),
        JSON.stringify(r.sink.saves),
        JSON.stringify(summary),
        JSON.stringify(r.host.log),
        JSON.stringify(r.prompter.requests),
        String(caught),
      );
    }
    blobs.push(JSON.stringify(spies.map((s) => s.mock.calls)));
    spies.forEach((s) => s.mockRestore());

    const all = blobs.join('\n');
    for (const secret of [SENTINEL.username, SENTINEL.password, SENTINEL.otp, SENTINEL.captcha]) {
      expect(all).not.toContain(secret);
    }
    // No page HTML or full bank URL in what the UI or the store sees.
    const uiAndStore = blobs.filter((_, i) => i % 7 !== 4).join('\n');
    expect(uiAndStore).not.toMatch(/<html|<form|<div|reset your password/i);
    expect(uiAndStore).not.toMatch(/https:\/\/(m\.)?bank\.example\//);
  });
});
