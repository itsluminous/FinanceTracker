import { materialize, planFull, planRetry, getRetryOffer, STALE_RUN_MS } from '../plan';
import { MemoryRefreshStore, StoreValidationError, type RefreshRun, type RefreshStep } from '../storage';
import { capAfterSecurityPrompt, effectiveLoginMode, raiseLoginModeCap, COOL_OFF_MS } from '../policy';
import { secretRef } from '../secrets';
import type { LoginTarget, TargetKind } from '../types';
import { blockNetwork } from '../testing/network-guard';

blockNetwork();

const M = '00000000-0000-4000-8000-0000000000a1';
const logins: LoginTarget[] = [
  { id: 'hdfc-ravi', provider: 'hdfc', label: 'HDFC - Ravi', loginMode: 'user_types', memberId: M },
  { id: 'pnb-ravi', provider: 'pnb', label: 'PNB - Ravi', loginMode: 'auto', memberId: M },
  { id: 'pnb-sita', provider: 'pnb', label: 'PNB - Sita', loginMode: 'auto', memberId: M },
];
/** HDFC and PNB both read balances and deposits (their adapters' targets). */
const targetsOf = (): readonly TargetKind[] => ['balances', 'deposits'];
const key = (s: { kind: string; target: string | null; loginId: string }) => `${s.kind}:${s.target ? `${s.target}@` : ''}${s.loginId}`;

let n = 0;
const newId = () => `id-${++n}`;

function run(id: string, overrides: Partial<RefreshRun> = {}): RefreshRun {
  return { id, recordDate: '2026-12-05', mode: 'full', parentRunId: null, status: 'running', startedAt: 1000, finishedAt: null, ...overrides };
}

describe('planFull', () => {
  it('makes one login step per login and one read per adapter target (3 + 3 x 2 = 9)', () => {
    const steps = planFull(logins, targetsOf);
    expect(steps).toHaveLength(9);
    expect(steps.filter((s) => s.kind === 'login')).toHaveLength(3);
    expect(steps.filter((s) => s.kind === 'read')).toHaveLength(6);
    expect(steps.map(key)).toEqual([
      'login:hdfc-ravi', 'read:balances@hdfc-ravi', 'read:deposits@hdfc-ravi',
      'login:pnb-ravi', 'read:balances@pnb-ravi', 'read:deposits@pnb-ravi',
      'login:pnb-sita', 'read:balances@pnb-sita', 'read:deposits@pnb-sita',
    ]);
  });

  it('plans no read for a provider without targets (no adapter in this build)', () => {
    expect(planFull(logins.slice(0, 1), () => []).map(key)).toEqual(['login:hdfc-ravi']);
  });
});

describe('planRetry', () => {
  it('takes every step not done plus its login, and links each to the parent step', () => {
    const parent = materialize('r1', planFull(logins, targetsOf), newId);
    const set = (k: string, status: RefreshStep['status']) => {
      parent.find((p) => key(p) === k)!.status = status;
    };
    parent.forEach((s) => (s.status = 'done'));
    set('read:deposits@hdfc-ravi', 'failed'); // HDFC: only the deposits read failed
    set('login:pnb-sita', 'failed'); // PNB Sita: login failed...
    set('read:balances@pnb-sita', 'skipped'); // ...so its reads were skipped
    set('read:deposits@pnb-sita', 'skipped');

    const retry = planRetry(parent, logins, targetsOf);
    expect(retry.map(key)).toEqual([
      'login:hdfc-ravi', 'read:deposits@hdfc-ravi',
      'login:pnb-sita', 'read:balances@pnb-sita', 'read:deposits@pnb-sita',
    ]);
    const parentLogin = parent.find((p) => p.kind === 'login' && p.loginId === 'hdfc-ravi')!;
    expect(retry[0].retryOf).toBe(parentLogin.id); // the login was done before; it re-runs as a prerequisite
    expect(retry.every((s) => s.retryOf !== null)).toBe(true);
  });

  it('retries steps left running by a crash and drops steps no longer in Settings', () => {
    const parent = materialize('r1', planFull(logins, targetsOf), newId);
    parent.forEach((s) => (s.status = 'done'));
    parent.find((p) => key(p) === 'read:balances@pnb-ravi')!.status = 'running';
    const retry = planRetry(parent, logins.filter((l) => l.id !== 'hdfc-ravi'), targetsOf);
    expect(retry.map(key)).toEqual(['login:pnb-ravi', 'read:balances@pnb-ravi']);
  });

  it('is empty when the parent run is all done', () => {
    const parent = materialize('r1', planFull(logins, targetsOf), newId);
    parent.forEach((s) => (s.status = 'done'));
    expect(planRetry(parent, logins, targetsOf)).toEqual([]);
  });
});

describe('MemoryRefreshStore', () => {
  it('stores and returns runs and steps in order', async () => {
    const store = new MemoryRefreshStore();
    const steps = materialize('r1', planFull(logins, targetsOf), newId);
    await store.createRun(run('r1'), steps);
    await store.updateStep(steps[0].id, { status: 'failed', errorCode: 'otp_timeout', finishedAt: 2000 });
    const back = await store.listSteps('r1');
    expect(back.map((s) => s.id)).toEqual(steps.map((s) => s.id));
    expect(back[0]).toMatchObject({ status: 'failed', errorCode: 'otp_timeout' });
  });

  it('refuses unknown keys, secret handles and free text in records', async () => {
    const store = new MemoryRefreshStore();
    const steps = materialize('r1', planFull(logins, targetsOf), newId);
    await store.createRun(run('r1'), steps);
    const sid = steps[0].id;
    await expect(store.updateStep(sid, { password: 'x' } as never)).rejects.toBeInstanceOf(StoreValidationError);
    await expect(store.updateStep(sid, { errorCode: 'OTP was 123456' } as never)).rejects.toBeInstanceOf(StoreValidationError);
    await expect(store.updateStep(sid, { status: secretRef('x', 'password') } as never)).rejects.toBeInstanceOf(StoreValidationError);
    await expect(store.updateRun('r1', { html: '<html>' } as never)).rejects.toBeInstanceOf(StoreValidationError);
    await expect(store.createRun({ ...run('r2'), note: 'hi' } as never, [])).rejects.toBeInstanceOf(StoreValidationError);
    await expect(
      store.setLoginPolicy({ loginId: 'hdfc-ravi', modeCap: 'auto', raiseBlockedUntil: null, lastSecurityPromptAt: null, username: 'u' } as never),
    ).rejects.toBeInstanceOf(StoreValidationError);
  });

  it('rejects a login step with a target, a read step without one, and an unknown target', async () => {
    const store = new MemoryRefreshStore();
    const [login, read] = materialize('r1', planFull(logins, targetsOf), newId);
    await expect(store.createRun(run('r1'), [{ ...login, target: 'balances' }])).rejects.toBeInstanceOf(StoreValidationError);
    await expect(store.createRun(run('r2'), [{ ...read, target: null }])).rejects.toBeInstanceOf(StoreValidationError);
    await expect(store.createRun(run('r3'), [{ ...read, target: 'card 1234' as never }])).rejects.toBeInstanceOf(StoreValidationError);
  });
});

describe('getRetryOffer', () => {
  it('offers the unfinished steps of the latest partial run for the day', async () => {
    const store = new MemoryRefreshStore();
    const older = materialize('r1', planFull(logins, targetsOf), newId);
    await store.createRun(run('r1', { status: 'done', startedAt: 1 }), older);
    const latest = materialize('r2', planFull(logins, targetsOf), newId);
    latest.forEach((s, i) => (s.status = i === 2 ? 'failed' : 'done'));
    await store.createRun(run('r2', { status: 'partial', startedAt: 2 }), latest);
    const offer = await getRetryOffer(store, '2026-12-05', 1000);
    expect(offer?.run.id).toBe('r2');
    expect(offer?.unfinished.map((s) => s.id)).toEqual([latest[2].id]);
    expect(await getRetryOffer(store, '2026-12-04', 1000)).toBeNull();
  });

  it('offers a run left running after an hour (crash or store outage), but not one still running', async () => {
    const store = new MemoryRefreshStore();
    const steps = materialize('r1', planFull(logins, targetsOf), newId);
    await store.createRun(run('r1', { status: 'running', startedAt: 0 }), steps);
    expect(await getRetryOffer(store, '2026-12-05', 10 * 60 * 1000)).toBeNull();
    expect((await getRetryOffer(store, '2026-12-05', STALE_RUN_MS))?.unfinished).toHaveLength(steps.length);
  });

  it('offers nothing when the latest run is done', async () => {
    const store = new MemoryRefreshStore();
    await store.createRun(run('r1', { status: 'done' }), []);
    expect(await getRetryOffer(store, '2026-12-05', 1000)).toBeNull();
  });
});

describe('login-mode policy', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('uses the lowest of Settings, the adapter cap and the stored cap', () => {
    expect(effectiveLoginMode('auto', 'auto', null)).toBe('auto');
    expect(effectiveLoginMode('auto', 'user_types', null)).toBe('user_types'); // HDFC
    expect(effectiveLoginMode('autofill', 'auto', null)).toBe('autofill');
    expect(effectiveLoginMode('auto', 'auto', capAfterSecurityPrompt('x', 0))).toBe('user_types');
  });

  it('refuses to lift the cap on day 6 and lifts it on day 8', async () => {
    const store = new MemoryRefreshStore();
    const t0 = Date.UTC(2026, 11, 5);
    await store.setLoginPolicy(capAfterSecurityPrompt('pnb-ravi', t0));
    expect(await raiseLoginModeCap(store, 'pnb-ravi', t0 + 6 * DAY)).toEqual({ ok: false, reason: 'cool_off', until: t0 + COOL_OFF_MS });
    expect(effectiveLoginMode('auto', 'auto', await store.getLoginPolicy('pnb-ravi'))).toBe('user_types');
    expect(await raiseLoginModeCap(store, 'pnb-ravi', t0 + 8 * DAY)).toEqual({ ok: true });
    expect(effectiveLoginMode('auto', 'auto', await store.getLoginPolicy('pnb-ravi'))).toBe('auto');
  });
});
