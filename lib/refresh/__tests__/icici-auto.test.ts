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
import { isRendered } from '../dom';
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
    'icici:busy-after-puzzle': read('desktop/login-busy-after-puzzle.html'),
    'icici:login-again': read('desktop/login-again.html'),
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
    // The page was the person's while the puzzle showed: the lock was given back before the ask.
    const ask = r.events.findIndex((e) => e.type === 'needs_user');
    const locksBefore = r.events.slice(0, ask).filter((e) => e.type === 'page_lock').map((e) => (e as { locked: boolean }).locked);
    expect(locksBefore.length).toBeGreaterThan(0);
    expect(locksBefore[locksBefore.length - 1]).toBe(false);
    noSecretLeaked(r);
  });

  it('the sign-in form left filled after the puzzle closes is never submitted again: login_unconfirmed, and the next run skips the login', async () => {
    const r = rig('icici:puzzle', (c, h) => once(c, () => showing(h, 'icici:puzzle'), () => void c.sleep(10_000).then(() => h.pageMorph('icici:puzzle-closed'))));
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(blocksNextRun('login_unconfirmed')).toBe(true);
    expect(summary.blockedLogins.map((b) => b.loginId)).toEqual([LOGIN_ID]);
  });

  it('a puzzle solved while ICICI goes on checking (Google\'s hidden wrapper still in the page) is waited on, then reads', async () => {
    const r = rig('icici:puzzle', (c, h) =>
      once(c, () => showing(h, 'icici:puzzle'), () => {
        void c.sleep(15_000).then(() => {
          h.pageMorph('icici:busy-after-puzzle');
          route(c, h, ICICI.overview, 5000);
        });
      }),
    );
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    // The live line moves on from the puzzle once it is gone: it says the app waits for ICICI.
    const said = r.events.flatMap((e) => (e.type === 'action' ? [e.description] : []));
    const puzzleAt = said.indexOf('Wait for the picture puzzle');
    expect(puzzleAt).toBeGreaterThanOrEqual(0);
    expect(said.slice(puzzleAt + 1)).toContain('Wait for the site to answer');
  });

  it('a puzzle already up before anything is typed is handed over, then the app fills and taps Login as usual', async () => {
    const before = read('desktop/login-puzzle.html').html.replace(/ disabled="true"/g, '').replace(/<ngb-modal-window[\s\S]*?<\/ngb-modal-window>\n?/, '').replace(/<app-new-loader>[\s\S]*?<\/app-new-loader>\n?/, '');
    const r = adapterRig({
      adapter: iciciAdapter,
      host: (c) => {
        const h = autoHost(c, 'icici:busy');
        (h as unknown as Internals).cfg.pages[ICICI.login] = { html: before, title: 'ICICI Bank- Net Banking' };
        return h;
      },
      logins: [iciciLogin(LOGIN_ID, { loginMode: 'auto' })],
    });
    once(r.clock, () => r.host.currentUrl === ICICI.login, () => void r.clock.sleep(10_000).then(() => r.host.pageMorph('icici:login-again')));
    once(r.clock, () => showing(r.host, 'icici:busy'), () => route(r.clock, r.host, ICICI.overview, 3000));
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(loginPrompts(r.events)).toEqual(['login:solve_puzzle:false']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
  });

  it('ICICI checking for longer than the answer wait is waited on once more, then the overview is read', async () => {
    const r = rig('icici:busy', (c, h) => once(c, () => showing(h, 'icici:busy'), () => route(c, h, ICICI.overview, 45_000)));
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
  });

  it('a puzzle drawn while ICICI is still checking, after the answer wait, is handed over and the login finishes', async () => {
    const r = rig('icici:busy', (c, h) =>
      once(c, () => showing(h, 'icici:busy'), () => {
        void c.sleep(35_000).then(() => {
          h.pageMorph('icici:puzzle');
          void c.sleep(10_000).then(() => {
            h.pageMorph('icici:busy-after-puzzle');
            route(c, h, ICICI.overview, 3000);
          });
        });
      }),
    );
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(loginPrompts(r.events)).toEqual(['login:solve_puzzle:false']);
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
  });

  it('ICICI checking the login without end stops it within its bounded waits: no second tap, login_unconfirmed', async () => {
    const r = rig('icici:busy');
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    // Well inside the login window: the submit's answer wait and the one wait for a page after it.
    const login = summary.steps.find((st) => st.kind === 'login');
    expect((login?.finishedAt ?? Infinity) - start).toBeLessThan(2 * 60_000);
  });

  it('the sign-in form back with its fields enabled after Login is a refusal: nothing typed or tapped again, login_rejected', async () => {
    const r = rig('icici:busy', (c, h) => once(c, () => showing(h, 'icici:busy'), () => void c.sleep(3000).then(() => h.pageMorph('icici:login-again'))));
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_rejected)');
    expect(loginClicks(r.host)).toEqual([SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(summary.blockedLogins.map((b) => b.loginId)).toEqual([LOGIN_ID]);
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
    expect(summary.blockedLogins.map((b) => b.loginId)).toEqual([LOGIN_ID]);
    // The reads did not run.
    expect(r.sink.saves).toEqual([]);
  });
});

describe('ICICI puzzle and busy pages (adapter)', () => {
  const page = (rel: string) => ({ url: ICICI.login, title: '', doc: new DOMParser().parseFromString(read(rel).html, 'text/html') });

  it('the puzzle shows only while Google\'s challenge frame is visible', () => {
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-puzzle.html'))).toBe(true);
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-puzzle-closed.html'))).toBe(false);
    expect(iciciAdapter.puzzleShows?.(page('synthetic/login.html'))).toBe(false);
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-busy.html'))).toBe(false);
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-busy-after-puzzle.html'))).toBe(false);
    // The reCAPTCHA badge's anchor frame, on every sign-in page, is never the puzzle.
    expect(page('desktop/login-again.html').doc.querySelector('iframe[src*="recaptcha/enterprise/anchor"]')).not.toBeNull();
    expect(iciciAdapter.puzzleShows?.(page('desktop/login-again.html'))).toBe(false);
  });

  it('a puzzle under a modal library\'s aria-hidden (set on the body\'s other children while a modal is open) still shows', () => {
    const p = page('desktop/login-puzzle.html');
    const wrapper = p.doc.querySelector('iframe[src*="bframe"]')?.closest('body > div');
    expect(wrapper).not.toBeNull();
    wrapper?.setAttribute('aria-hidden', 'true');
    expect(iciciAdapter.puzzleShows?.(p)).toBe(true);
    // Google's own hiding still counts, written any way.
    for (const style of ['opacity: 0%', 'opacity:0 !important', 'display: none']) {
      const q = page('desktop/login-puzzle.html');
      q.doc.querySelector('iframe[src*="bframe"]')?.closest('body > div')?.setAttribute('style', style);
      expect(iciciAdapter.puzzleShows?.(q)).toBe(false);
    }
  });

  it('the puzzle frame is a blocker of its own while drawn, and not once Google hides it', () => {
    const frameOf = (rel: string) => page(rel).doc.querySelector('iframe[src*="bframe"]') as Element;
    const own = iciciAdapter.blockers.filter((b) => frameOf('desktop/login-puzzle.html').matches(b));
    // Matched by the puzzle selectors themselves, not only by the modal ICICI may show with it.
    expect(own.length).toBeGreaterThan(0);
    expect(isRendered(frameOf('desktop/login-puzzle.html'))).toBe(true);
    expect(isRendered(frameOf('desktop/login-puzzle-closed.html'))).toBe(false);
    // The badge's anchor frame blocks nothing.
    const anchor = page('desktop/login-again.html').doc.querySelector('iframe[src*="anchor"]') as Element;
    expect(iciciAdapter.blockers.some((b) => anchor.matches(b))).toBe(false);
  });

  it('while ICICI is busy after Login the page is not one to act on, and with the puzzle up it is the person\'s', () => {
    const busy = page('desktop/login-busy.html');
    expect(iciciAdapter.next({ kind: 'login', mode: 'auto' }, busy, iciciAdapter.classify(busy))).toEqual({ type: 'blocked', reason: 'unknown_page' });
    // One field disabled is not ICICI checking the login.
    const one = page('desktop/login-again.html');
    one.doc.querySelector(SEL.username)?.setAttribute('disabled', 'true');
    expect(iciciAdapter.next({ kind: 'login', mode: 'auto' }, one, iciciAdapter.classify(one))).toEqual({ type: 'needs_user', kind: 'login' });
    // Only in auto: in typing and filling the person signs in and the
    // engine waits on the URL, and during a read the login page is a lost session, as before.
    for (const mode of ['user_types', 'autofill'] as const) expect(iciciAdapter.next({ kind: 'login', mode }, busy, iciciAdapter.classify(busy))).toEqual({ type: 'needs_user', kind: 'login' });
    expect(iciciAdapter.next({ kind: 'read', target: { kind: 'balances' } as never }, busy, iciciAdapter.classify(busy))).toEqual({ type: 'needs_user', kind: 'login' });
    const puzzle = page('desktop/login-puzzle.html');
    expect(iciciAdapter.next({ kind: 'login', mode: 'auto' }, puzzle, iciciAdapter.classify(puzzle))).toEqual({ type: 'needs_user', kind: 'login' });
  });
});
