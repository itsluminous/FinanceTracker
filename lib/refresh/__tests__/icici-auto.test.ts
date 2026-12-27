/**
 * ICICI in "Fully automatic" (pf-icici-full-auto): the app types the saved user ID and password,
 * taps Login and waits for ICICI's answer. ICICI's sign-in as seen live on 2026-12-27 (structure
 * only, kupraki signing in): after Login it disables both fields and shows a loader for 2 to 4
 * seconds, then routes to the overview. Its invisible reCAPTCHA may draw Google's picture puzzle
 * instead: the app hands that to the person on the page, taps nothing, and carries on once the
 * page moves past it. No ICICI OTP page has been seen, so a page after Login that the reader does
 * not know stops the login. Hand-written pages (made-up values), a fake host, no network.
 */
import * as fs from 'fs';
import * as path from 'path';
import { blocksNextRun } from '../attempts';
import type { FakeClock } from '../clock';
import { iciciAdapter } from '../adapters/icici';
import { adapterRig, fills } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets, type FakePage, type Transition } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { ICICI, ICICI_FIXTURES, iciciHost, iciciLogin, SEL } from '../testing/icici-scenario';
import type { RefreshEvent } from '../events';
import { providerById, offeredLoginModes, defaultLoginMode, type ProviderEntry } from '@/lib/providers/registry';

blockNetwork();

const LOGIN_ID = 'icici-auto-1';
/** Made up. */
const VAULT = { username: 'MADE-UP-ICICI-USER', password: 'MADE-UP-ICICI-PASS' };
const read = (rel: string): FakePage => ({ html: fs.readFileSync(path.join(ICICI_FIXTURES, rel), 'utf8'), title: 'ICICI Bank- Net Banking' });
const UNKNOWN = 'https://retailnetbanking.icici.bank.in/otp-verification';

type Internals = {
  cfg: { pages: Record<string, FakePage>; clicks: Record<string, Record<string, Transition>>; secrets: unknown };
  apply: (w: unknown, outcome: Transition) => void;
  focused: () => unknown;
};

/**
 * ICICI's host with the sign-in pages of Fully automatic. `onLogin` is what ICICI draws in place
 * when Login is tapped (its busy state, or the puzzle over it).
 */
function autoHost(clock: FakeClock, onLogin: string): FakeHost {
  const h = iciciHost(clock, { secrets: fixedSecrets({ [LOGIN_ID]: VAULT }) });
  const i = h as unknown as Internals;
  Object.assign(i.cfg.pages, {
    'icici:busy': read('desktop/login-busy.html'),
    'icici:puzzle': read('desktop/login-puzzle.html'),
    'icici:puzzle-closed': read('desktop/login-puzzle-closed.html'),
    [UNKNOWN]: read('synthetic/logged-out.html'),
  });
  i.cfg.clicks[ICICI.login] = { ...i.cfg.clicks[ICICI.login], [SEL.loginSubmit]: { morph: onLogin } };
  return h;
}

/** ICICI's router moving the window in place (pushState: same load), after `afterMs`. */
function route(clock: FakeClock, h: FakeHost, to: string, afterMs: number): void {
  void clock.sleep(afterMs).then(() => {
    const i = h as unknown as Internals;
    i.apply(i.focused(), { route: to });
  });
}

/** Runs `act` once `when` holds, checking every 200 ms of fake time. */
function once(clock: FakeClock, when: () => boolean, act: () => void): void {
  void (async () => {
    for (let n = 0; n < 5000 && !when(); n++) await clock.sleep(200);
    if (when()) act();
  })();
}

function rig(onLogin: string, site?: (clock: FakeClock, h: FakeHost) => void) {
  const r = adapterRig({ adapter: iciciAdapter, host: (c) => autoHost(c, onLogin), logins: [iciciLogin(LOGIN_ID, { loginMode: 'auto' })] });
  site?.(r.clock, r.host);
  return r;
}

const loginClicks = (h: FakeHost) => h.log.filter((a) => a.op === 'click' && (a as { url: string }).url === ICICI.login).map((a) => (a as { selector: string }).selector);
const loginPrompts = (events: RefreshEvent[]) => events.flatMap((e) => (e.type === 'needs_user' ? [`${e.kind}:${e.loginHelp ?? '-'}:${e.inApp}`] : []));
const showing = (h: FakeHost, key: string) => h.contentKey === key;

function noSecretLeaked(r: ReturnType<typeof rig>): void {
  for (const where of [r.host.log, r.events, r.sink.saves]) {
    const text = JSON.stringify(where);
    for (const v of Object.values(VAULT)) expect(text).not.toContain(v);
  }
}

describe('ICICI in the registry', () => {
  it('offers Fully automatic, while a new login still starts at filling', () => {
    const icici = providerById('icici') as ProviderEntry;
    expect(icici.maxLoginMode).toBe('auto');
    expect(offeredLoginModes(icici)).toEqual(['user_types', 'autofill', 'auto']);
    expect(defaultLoginMode(icici)).toBe('autofill');
  });
});

describe('ICICI, fully automatic', () => {
  it('types the user ID and password, taps Login once, waits while ICICI is busy, and reads', async () => {
    const r = rig('icici:busy', (c, h) => once(c, () => showing(h, 'icici:busy'), () => route(c, h, ICICI.overview, 3000)));
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.events.find((e) => e.type === 'login_mode')).toMatchObject({ requested: 'auto', used: 'auto' });
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    // Nothing to ask: no CAPTCHA, no OTP, no hand-over.
    expect(r.prompter.requests).toEqual([]);
    expect(loginPrompts(r.events)).toEqual([]);
    noSecretLeaked(r);
  });

  it('hands the picture puzzle to the person on the page, taps nothing meanwhile, and carries on once ICICI moves past it', async () => {
    const r = rig('icici:puzzle', (c, h) =>
      // The person solves it 40 s later; ICICI then finishes the login by itself.
      once(c, () => showing(h, 'icici:puzzle'), () => {
        void c.sleep(40_000).then(() => {
          h.pageMorph('icici:busy');
          route(c, h, ICICI.overview, 2000);
        });
      }),
    );
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    // Told plainly, on the page, not in an app prompt.
    expect(loginPrompts(r.events)).toEqual(['login:solve_puzzle:false']);
    expect(r.events.filter((e) => e.type === 'needs_user_cleared').map((e) => (e as { outcome: string }).outcome)).toEqual(['page_moved_on']);
    // One Login tap, two fills: nothing typed or tapped while the puzzle showed.
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(r.prompter.requests).toEqual([]);
    // The page was the person's while the puzzle showed: no lock held.
    const locks = r.events.filter((e) => e.type === 'page_lock').map((e) => (e as { locked: boolean }).locked);
    expect(locks[locks.length - 1]).toBe(false);
    noSecretLeaked(r);
  });

  it('the sign-in form left filled after the puzzle closes is never submitted again: login_unconfirmed, and the next run skips the login', async () => {
    const r = rig('icici:puzzle', (c, h) => once(c, () => showing(h, 'icici:puzzle'), () => void c.sleep(10_000).then(() => h.pageMorph('icici:puzzle-closed'))));
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(blocksNextRun('login_unconfirmed')).toBe(true);
  });

  it('a puzzle never solved ends with the login window: nothing tapped again, login_unconfirmed', async () => {
    const r = rig('icici:puzzle');
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    expect(r.events.filter((e) => e.type === 'needs_user_cleared').map((e) => (e as { outcome: string }).outcome)).toContain('timeout');
  });

  it('a page after Login that the reader does not know (an OTP page nobody has seen) stops the login: no second tap, nothing asked', async () => {
    const r = rig('icici:busy', (c, h) => once(c, () => showing(h, 'icici:busy'), () => route(c, h, UNKNOWN, 2000)));
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    expect(r.prompter.requests).toEqual([]);
    expect(stepCodes(summary).slice(1).every((s) => s.endsWith('=skipped') || s.includes('skipped'))).toBe(true);
  });
});

describe('ICICI puzzle and busy pages (adapter)', () => {
  const page = (rel: string) => ({ url: ICICI.login, title: '', doc: new DOMParser().parseFromString(read(rel).html, 'text/html') });

  it('the puzzle shows only while Google\'s challenge frame is visible', () => {
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-puzzle.html'))).toBe(true);
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-puzzle-closed.html'))).toBe(false);
    expect(iciciAdapter.puzzleShows?.(page('synthetic/login.html'))).toBe(false);
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-busy.html'))).toBe(false);
  });

  it('a visible puzzle blocks every tap the app might make', () => {
    const doc = page('desktop/login-puzzle.html').doc;
    expect(iciciAdapter.blockers.some((b) => doc.querySelector(b) !== null)).toBe(true);
  });

  it('while ICICI is busy after Login the reader waits, and with the puzzle up it leaves the page to the person', () => {
    const busy = page('desktop/login-busy.html');
    const d = iciciAdapter.next({ kind: 'login', mode: 'auto' }, busy, iciciAdapter.classify(busy));
    expect(d.type).toBe('waitFor');
    const puzzle = page('desktop/login-puzzle.html');
    expect(iciciAdapter.next({ kind: 'login', mode: 'auto' }, puzzle, iciciAdapter.classify(puzzle))).toEqual({ type: 'needs_user', kind: 'login' });
  });
});
