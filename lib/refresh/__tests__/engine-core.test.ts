import { exampleAdapter } from '../adapters/example';
import { blockNetwork } from '../testing/network-guard';
import { rig, stepCodes } from '../testing/rig';
import { exampleLogin, SENTINEL } from '../testing/scenario';

blockNetwork();

const D = 'https://bank.example';
const M = 'https://m.bank.example';

describe('RefreshEngine: full refresh', () => {
  it('logs in through CAPTCHA and OTP and reads every account on the desktop site', async () => {
    const r = rig({ answers: [{ value: SENTINEL.captcha }, { value: SENTINEL.otp }] });
    const summary = await r.run();
    expect(summary.status).toBe('done');
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.sink.saves).toEqual([
      {
        runId: summary.runId,
        recordDate: '2026-12-05',
        loginId: 'login-1',
        memberId: 'member-1',
        provider: 'example',
        target: 'balances',
        holdings: [
          { ref: '1234', kind: 'savings', label: 'Savings', valuePaise: 12345678 },
          { ref: '5678', kind: 'current', label: 'Current', valuePaise: -250000 },
        ],
      },
      {
        runId: summary.runId,
        recordDate: '2026-12-05',
        loginId: 'login-1',
        memberId: 'member-1',
        provider: 'example',
        target: 'deposits',
        holdings: [
          { ref: 'fd-20270315', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 5000000, maturityDate: '2027-03-15' },
          { ref: 'fd-20271201', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 10000000, maturityDate: '2027-12-01' },
          // Linked to another account on the page: PersonalFinance keeps every deposit of the login.
          { ref: 'fd-20280630', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 2500000, maturityDate: '2028-06-30' },
        ],
      },
    ]);
    expect(summary.results.map((x) => [x.target, x.count, x.totalPaise, x.saved])).toEqual([
      ['balances', 2, 12095678, true],
      ['deposits', 3, 17500000, true],
    ]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    const stored = await r.store.listSteps(summary.runId);
    expect(stored.every((s) => s.status === 'done')).toBe(true);
    expect((await r.store.getRun(summary.runId))?.status).toBe('done');
  });

  it('adapts to the mobile site, where the CAPTCHA sits in the login form', async () => {
    const r = rig({ scenario: { layout: 'mobile' }, answers: [{ value: SENTINEL.captcha }, { value: SENTINEL.otp }] });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.host.currentUrl.startsWith(M)).toBe(true);
    expect(r.sink.saves[0].holdings[0]).toMatchObject({ ref: '1234', valuePaise: 12345678 });
    expect(r.sink.saves[1].holdings.map((h) => h.valuePaise)).toEqual([5000000, 10000000]);
    const fills = r.host.log.filter((a) => a.op === 'fill').map((a) => (a as { selector: string }).selector);
    expect(fills).toEqual(['input[name="uid"]', 'input[name="pwd"]', 'input[name="cap"]', 'input[name="otp"]']);
  });

  it('follows the bank into a new tab after login', async () => {
    const r = rig({ scenario: { captcha: false, otp: false, newTabAfterLogin: true } });
    const summary = await r.run();
    expect(summary.status).toBe('done');
    expect(r.host.log.some((a) => a.op === 'focusWindow')).toBe(true);
    expect(r.events.some((e) => e.type === 'action' && e.description === 'Switch to the new provider tab')).toBe(true);
  });

  it('keeps balances read before a later failure, and ends partial', async () => {
    const r = rig({ scenario: { captcha: false, otp: false, missingPages: [`${D}/app/deposits`] } });
    const summary = await r.run();
    expect(summary.status).toBe('partial');
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=failed(layout_changed)']);
    expect(r.sink.saves.map((s) => [s.target, s.holdings.length])).toEqual([['balances', 2]]);
    expect(summary.retryableStepIds).toEqual([summary.steps[2].id]);
  });

  it('retry failed only re-runs the failed steps and their login', async () => {
    const first = rig({ scenario: { captcha: false, otp: false, missingPages: [`${D}/app/deposits`] } });
    const partial = await first.run();
    const second = rig({ scenario: { captcha: false, otp: false }, store: first.store, clock: first.clock });
    const retry = await second.run({ mode: 'retry_failed', parentRunId: partial.runId });
    expect(retry.status).toBe('done');
    expect(retry.parentRunId).toBe(partial.runId);
    expect(stepCodes(retry)).toEqual(['login=done', 'read:deposits=done']);
    expect(retry.steps[1].retryOf).toBe(partial.steps[2].id);
    expect(second.sink.saves.map((s) => [s.runId, s.target, s.holdings.length])).toEqual([[retry.runId, 'deposits', 3]]);
    expect((await first.store.getRun(retry.runId))?.mode).toBe('retry_failed');
  });

  it('refuses retry_failed without a known parent run', async () => {
    const r = rig();
    await expect(r.run({ mode: 'retry_failed' })).rejects.toThrow('parentRunId');
    await expect(r.run({ mode: 'retry_failed', parentRunId: 'nope' })).rejects.toThrow('parent run not found');
  });

  it('fails an unrecognized page after the password went in as login_unconfirmed and skips that login\'s reads', async () => {
    const r = rig({ scenario: { captcha: false, otp: false, landing: '/maintenance' } });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual([
      'login=failed(login_unconfirmed)',
      'read:balances=skipped(login_failed)',
      'read:deposits=skipped(login_failed)',
    ]);
    expect(r.sink.saves).toEqual([]);
  });

  it('stops at a page off the bank\'s origins before filling anything there', async () => {
    const r = rig({ scenario: { captcha: false, otp: false, redirects: { [`${D}/login`]: 'https://evil.example/login' } } });
    const summary = await r.run();
    expect(summary.steps[0].errorCode).toBe('unexpected_origin');
    expect(r.host.log.filter((a) => a.op === 'fill')).toEqual([]);
  });

  it('gives up after a few adapter navigations when navigation goes nowhere', async () => {
    // Each round asks for a new URL of a page that asks again: stopped at MAX_NAVIGATES_PER_STEP (3),
    // before the round cap (a click that changes nothing is stopped by the no-progress check:
    // engine-fd-details.test.ts, R7).
    let n = 0;
    const stuck = {
      ...exampleAdapter,
      next: (goal: Parameters<typeof exampleAdapter.next>[0], page: Parameters<typeof exampleAdapter.next>[1], c: Parameters<typeof exampleAdapter.next>[2]) =>
        goal.kind === 'login' ? exampleAdapter.next(goal, page, c) : { type: 'navigate' as const, url: `${D}/app/home?n=${++n}`, label: 'Home' },
    };
    const r = rig({ scenario: { captcha: false, otp: false }, adapter: stuck, options: { maxRoundsPerStep: 5 } });
    const summary = await r.run();
    expect(stepCodes(summary).slice(1)).toEqual([
      'read:balances=failed(layout_changed)',
      'read:deposits=failed(layout_changed)',
    ]);
    // Three navigations per step, two read steps (the round cap of 5 is not reached).
    expect(r.host.log.filter((a) => a.op === 'navigate' && a.url.startsWith(`${D}/app/home?n=`))).toHaveLength(6);
  });

  it('never loads the same URL twice in a login (single-use bank links)', async () => {
    const stuck = {
      ...exampleAdapter,
      next: (goal: Parameters<typeof exampleAdapter.next>[0], page: Parameters<typeof exampleAdapter.next>[1], c: Parameters<typeof exampleAdapter.next>[2]) =>
        goal.kind === 'login' ? exampleAdapter.next(goal, page, c) : { type: 'navigate' as const, url: `${D}/app/home`, label: 'Home' },
    };
    const r = rig({ scenario: { captcha: false, otp: false }, adapter: stuck });
    const summary = await r.run();
    expect(stepCodes(summary).slice(1).every((c) => c.endsWith('failed(layout_changed)'))).toBe(true);
    expect(r.host.log.filter((a) => a.op === 'navigate' && a.url === `${D}/app/home`)).toHaveLength(1);
  });

  it('the round cap still applies below the navigation cap', async () => {
    let n = 0;
    const stuck = {
      ...exampleAdapter,
      next: (goal: Parameters<typeof exampleAdapter.next>[0], page: Parameters<typeof exampleAdapter.next>[1], c: Parameters<typeof exampleAdapter.next>[2]) =>
        goal.kind === 'login' ? exampleAdapter.next(goal, page, c) : { type: 'navigate' as const, url: `${D}/app/home?n=${++n}`, label: 'Home' },
    };
    const r = rig({ scenario: { captcha: false, otp: false }, adapter: stuck, options: { maxRoundsPerStep: 2 } });
    const summary = await r.run();
    expect(stepCodes(summary).slice(1).every((c) => c.endsWith('failed(layout_changed)'))).toBe(true);
    expect(r.host.log.filter((a) => a.op === 'navigate' && a.url.startsWith(`${D}/app/home?n=`))).toHaveLength(4);
  });

  it('fails a login whose bank has no adapter', async () => {
    const r = rig({ logins: [exampleLogin('login-1', { provider: 'nope' })] });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(no_adapter)');
  });

  it('pauses 5 seconds between logins', async () => {
    const r = rig({ scenario: { captcha: false, otp: false }, logins: [exampleLogin('login-1'), exampleLogin('login-2')] });
    const summary = await r.run();
    expect(summary.status).toBe('done');
    const firstEnd = Math.max(...summary.steps.filter((s) => s.loginId === 'login-1').map((s) => s.finishedAt ?? 0));
    const secondStart = summary.steps.find((s) => s.loginId === 'login-2' && s.kind === 'login')!.startedAt!;
    expect(secondStart - firstEnd).toBeGreaterThanOrEqual(5000);
  });

  it('cancels cleanly while waiting for the user', async () => {
    const ac = new AbortController();
    const r = rig({ answers: [{ never: true }] });
    const done = r.run({ signal: ac.signal });
    // Let the engine reach the CAPTCHA prompt, then cancel.
    for (let i = 0; i < 50 && r.prompter.requests.length === 0; i++) await new Promise((res) => setTimeout(res, 0));
    ac.abort();
    const summary = await done;
    expect(summary.status).toBe('cancelled');
    expect(stepCodes(summary)).toEqual([
      'login=failed(cancelled)',
      'read:balances=skipped(cancelled)',
      'read:deposits=skipped(cancelled)',
    ]);
  });
});
