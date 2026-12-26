/**
 * The engine's hand-over login (ProviderAdapter.handsOverAfterFill): in autofill the app types the
 * saved fields once, then the person does the rest on the provider's page and the engine waits on
 * the native URL as in user_types. Shown with EPFO's adapter on its hand-written pages (made-up
 * values, __fixtures__/epfo) and a fake host. No browser and no network.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ProviderAdapter } from '../adapter';
import { clearLoginBlock, loginBlocks } from '../attempts';
import { epfoAdapter } from '../adapters/epfo';
import { FakeClock } from '../clock';
import { SecretUnavailableError, type SecretResolver } from '../secrets';
import { adapterRig, fills } from '../testing/adapter-rig';
import { EPFO, EPFO_FIXTURES, epfoLogin, SEL } from '../testing/epfo-scenario';
import { FakeHost, fixedSecrets, type FakeHostConfig, type FakePage } from '../testing/fake-host';
import { PageLockError } from '../host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import type { LoginMode } from '../types';

blockNetwork();

const read = (rel: string) => fs.readFileSync(path.join(EPFO_FIXTURES, rel), 'utf8');
const OTP_URL = `${EPFO.login}?fx=otp`;
const SECURITY_URL = `${EPFO.home.replace('T1', 'T9')}`;
/** Made-up values only. */
const SAVED = fixedSecrets({ 'epfo-1': { username: 'made-up-uan', password: 'made-up-pass' } });

const handOver: ProviderAdapter = { ...epfoAdapter, maxLoginMode: 'autofill', handsOverAfterFill: true };

function host(clock: FakeClock, secrets: SecretResolver = SAVED, o: { sessionOpen?: boolean; loginHtml?: string; fills?: FakeHostConfig['fills'] } = {}): FakeHost {
  const pages: Record<string, FakePage> = {
    [EPFO.login]: { html: o.loginHtml ?? read('synthetic/passbook-login.html'), title: 'EPFO | Member Passbook' },
    [OTP_URL]: { html: read('synthetic/passbook-login-otp.html'), title: 'EPFO | Member Passbook' },
    [EPFO.home]: { html: read('desktop/home.html'), title: 'EPFO | Member Passbook | Home' },
    [SECURITY_URL]: { html: read('desktop/security-prompt.html'), title: 'EPFO | Member Passbook | Home' },
    [EPFO.loggedOut]: { html: read('synthetic/passbook-logged-out.html'), title: 'EPFO | Member Passbook' },
    // The OTP modal drawn into the same document (same URL and load), as EPFO's real page does.
    'epfo:otp-in-place': { html: read('synthetic/passbook-login-otp.html'), title: 'EPFO | Member Passbook' },
    // The sign-in form, drawn in place after an intro.
    'epfo:form': { html: read('synthetic/passbook-login.html'), title: 'EPFO | Member Passbook' },
  };
  return new FakeHost({
    pages,
    clicks: { [EPFO.home]: { [SEL.logout]: { goto: EPFO.loggedOut } } },
    redirects: o.sessionOpen ? { [EPFO.login]: EPFO.home } : {},
    ...(o.fills ? { fills: o.fills } : {}),
    secrets,
    clock,
  });
}

/** The person on the page: taps Sign In (the OTP modal shows), types the six boxes, and is in. */
function person(clock: FakeClock, h: FakeHost, landing: string = EPFO.home): void {
  void clock.sleep(20_000).then(() => {
    if (h.currentUrl === EPFO.login) h.userNavigate(OTP_URL);
    return clock.sleep(20_000).then(() => {
      if (h.currentUrl === OTP_URL) h.userNavigate(landing);
    });
  });
}

function rig(o: { adapter?: ProviderAdapter; mode?: LoginMode; secrets?: SecretResolver; sessionOpen?: boolean; loginHtml?: string; fills?: FakeHostConfig['fills']; landing?: string; noPerson?: boolean } = {}) {
  const r = adapterRig({
    adapter: o.adapter ?? handOver,
    host: (c) => host(c, o.secrets, o),
    logins: [epfoLogin('epfo-1', { loginMode: o.mode ?? 'autofill' })],
  });
  if (!o.noPerson) person(r.clock, r.host, o.landing);
  return r;
}

/** What the person was told on the page, in order: the login prompts' help kinds. */
const loginHints = (r: ReturnType<typeof rig>) => r.events.flatMap((e) => (e.type === 'needs_user' && e.kind === 'login' ? [e.loginHelp ?? 'none'] : []));
const LOGIN_HTML = read('synthetic/passbook-login.html');

const loginPageClicks = (h: FakeHost) => h.log.filter((a) => a.op === 'click' && (a as { url: string }).url.startsWith(EPFO.login)).length;

describe('hand-over login (fill, then the person finishes on the page)', () => {
  it('fills the saved UAN and password once, taps nothing, lets the person do the CAPTCHA and the OTP boxes, then reads', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    // Nothing on the login page or its OTP modal was tapped, and nothing was asked in the app.
    expect(loginPageClicks(r.host)).toBe(0);
    expect(r.prompter.requests).toEqual([]);
    // The person is told the app fills when the form shows, then that it filled and the rest is
    // theirs, then, when the OTP step loads, to finish the login there.
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_filled', 'handover_finish']);
    // Neither value reached the log, the events or the store: only [redacted] markers.
    for (const where of [r.host.log, r.events, r.sink.saves]) {
      expect(JSON.stringify(where)).not.toContain('made-up-pass');
      expect(JSON.stringify(where)).not.toContain('made-up-uan');
    }
    // Typed under the page lock, which is let go once the fields are in.
    expect(r.host.lockLog.filter((l) => l.op === 'fill').every((l) => l.locked)).toBe(true);
    const lastFill = r.host.lockLog.map((l) => l.op).lastIndexOf('fill');
    expect(r.host.lockLog.slice(lastFill).some((l) => l.op === 'lock' && !l.locked)).toBe(true);
    expect(r.sink.saves).toHaveLength(1);
  });

  it('is not used for auto: a hand-over provider in auto is driven by the app, which asks the CAPTCHA in the app (pf-full-auto-all)', async () => {
    const r = rig({ adapter: { ...handOver, maxLoginMode: 'auto' }, mode: 'auto', noPerson: true });
    const summary = await r.run();
    // Auto stays auto: no hand-over hint, the CAPTCHA asked in the app with the page's picture.
    expect(r.events.find((e) => e.type === 'login_mode')).toMatchObject({ requested: 'auto', used: 'auto' });
    expect(loginHints(r)).not.toContain('handover_wait');
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
    expect(r.prompter.requests[0].image).toBeDefined();
    // Nobody answered: nothing was submitted, and the step ends on the CAPTCHA, not as a refusal.
    expect(loginPageClicks(r.host)).toBe(0);
    expect(stepCodes(summary)[0]).toMatch(/^login=failed\((captcha_timeout|user_skipped)\)$/);
  });

  it('a login form that never shows: nothing typed, the person types the login and it still finishes', async () => {
    const r = rig({ loginHtml: read('synthetic/passbook-logged-out.html').replace(/id="username"/g, 'id="not-the-field"') });
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
  });

  it('a sign-in page whose form is not drawn yet: it waits for it, types nothing, and does not give up', async () => {
    const r = rig({ loginHtml: LOGIN_HTML.replace('id="password"', 'id="not-the-password"') });
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    // Still waiting when the person logs in by hand 40 polls later (an intro with its own Login).
    expect(loginHints(r)).toEqual(['handover_wait']);
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
  });

  it('a form drawn after an intro the person taps (the MF Central shape): it waits past three polls, then fills it', async () => {
    const r = rig({ loginHtml: LOGIN_HTML.replace('id="password"', 'id="not-the-password"'), noPerson: true });
    // Ten seconds on the intro, then the site draws the form in place and the person goes on.
    void r.clock.sleep(10_000).then(() => {
      r.host.pageMorph('epfo:form');
      person(r.clock, r.host);
    });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_filled', 'handover_finish']);
  });

  it('an OTP step drawn in place: the filled hint stays, which already covers it', async () => {
    const r = rig({ noPerson: true });
    void r.clock.sleep(20_000).then(() => {
      r.host.pageMorph('epfo:otp-in-place');
      return r.clock.sleep(20_000).then(() => r.host.userNavigate(EPFO.home));
    });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_filled']);
  });

  it('a password box switched to text after the read and before the typing: the password is not typed', async () => {
    const shown = LOGIN_HTML.replace('<input type="password" class="form-control form-control-login" id="password"', '<input type="text" class="form-control form-control-login" id="password"');
    const r = rig({ fills: { [EPFO.login]: { [SEL.username]: { morph: 'epfo:shown' } } } });
    (r.host as unknown as { cfg: { pages: Record<string, FakePage> } }).cfg.pages['epfo:shown'] = { html: shown, title: 'EPFO | Member Passbook' };
    await r.run();
    expect(fills(r.host)).toEqual([SEL.username]);
    expect(loginHints(r)).toContain('handover_not_filled');
  });

  it('a sign-in page saying the login was refused: nothing typed, the person is told to type it', async () => {
    const refused: ProviderAdapter = { ...handOver, classify: (p) => ({ ...epfoAdapter.classify(p), ...(p.url === EPFO.login ? { notice: 'bad_credentials' as const } : {}) }) };
    const r = rig({ adapter: refused });
    await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_not_filled']);
  });

  it('a sign-in page saying the account is locked: nothing typed, the step fails as locked', async () => {
    const locked: ProviderAdapter = { ...handOver, classify: (p) => ({ ...epfoAdapter.classify(p), ...(p.url === EPFO.login ? { notice: 'locked' as const } : {}) }) };
    const r = rig({ adapter: locked });
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(stepCodes(summary)[0]).toBe('login=failed(locked)');
  });

  it('the site moves to another page between the URL poll and the snapshot: nothing typed there', async () => {
    const r = rig({ noPerson: true });
    const windows = r.host.windows.bind(r.host);
    let once = true;
    r.host.windows = async () => {
      const w = await windows();
      if (once && r.host.currentUrl === EPFO.login) {
        once = false;
        r.host.userNavigate(EPFO.home);
      }
      return w;
    };
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(stepCodes(summary)[0]).toBe('login=failed(session_open)');
  });

  it('a page that goes to the home page within a poll of the fill: the step fails and nothing is read', async () => {
    const r = rig({ noPerson: true });
    void r.clock.sleep(500).then(() => r.host.userNavigate(EPFO.home));
    const summary = await r.run();
    // session_open, reported as login_unconfirmed because the password was already typed (counted).
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(r.sink.saves).toEqual([]);
  });

  it('a selector that matches two fields: nothing is typed (the native fill would take the first)', async () => {
    const twice = LOGIN_HTML.replace(/(<input[^>]*id="username"[^>]*>)/, '$1$1');
    expect(twice.match(/id="username"/g)).toHaveLength(2);
    const r = rig({ loginHtml: twice });
    await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(loginHints(r)).toContain('handover_not_filled');
  });

  it('a password box switched to text: the saved password is not typed into it', async () => {
    const shown = LOGIN_HTML.replace('<input type="password" class="form-control form-control-login" id="password"', '<input type="text" class="form-control form-control-login" id="password"');
    expect(shown).not.toBe(LOGIN_HTML);
    const r = rig({ loginHtml: shown });
    await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(loginHints(r)).toContain('handover_not_filled');
  });

  it('a page that reloads after the first field is filled again in full, not with the password alone', async () => {
    let first = true;
    const reload = { decide: () => (first ? ((first = false), { goto: EPFO.login }) : null) };
    const r = rig({ fills: { [EPFO.login]: { [SEL.username]: reload } } });
    const summary = await r.run();
    expect(fills(r.host)).toEqual([SEL.username, SEL.username, SEL.password]);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_filled', 'handover_finish']);
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
  });

  it('a page that keeps changing under the fill: three tries, then the person types', async () => {
    const reload = { decide: () => ({ goto: EPFO.login }) };
    const r = rig({ fills: { [EPFO.login]: { [SEL.username]: reload } } });
    await r.run();
    expect(fills(r.host)).toEqual([SEL.username, SEL.username, SEL.username]);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_not_filled']);
  });

  it('the page lock refused: nothing typed, and the person is told to type the login', async () => {
    const r = rig();
    r.host.failLock = new PageLockError('NOT_LOCKED');
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_not_filled']);
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
  });

  it('the person never finishes: login_unconfirmed, the login typed once and never again', async () => {
    const r = rig({ noPerson: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(login_unconfirmed)', 'read:holdings=skipped(login_failed)']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(loginPageClicks(r.host)).toBe(0);
  });

  it('a security prompt after the login: nothing on it clicked, and the login is capped at typing', async () => {
    const r = rig({ landing: SECURITY_URL });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(security_prompt)');
    expect(r.sink.saves).toEqual([]);
    expect((await r.store.getLoginPolicy('epfo-1'))?.modeCap).toBe('user_types');
    expect(r.events.some((e) => e.type === 'login_mode_lowered' && e.to === 'user_types')).toBe(true);
  });

  it('a locked vault: nothing typed, the step fails as vault_locked', async () => {
    const locked: SecretResolver = { resolve: async () => Promise.reject(new SecretUnavailableError('vault_locked')) };
    const r = rig({ secrets: locked, noPerson: true });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(vault_locked)');
    expect(r.host.fieldValue(SEL.username)).toBeUndefined();
    expect(r.host.fieldValue(SEL.password)).toBeUndefined();
  });

  it('a session still open: session_open before anything is typed', async () => {
    const r = rig({ sessionOpen: true, noPerson: true });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(session_open)');
    expect(fills(r.host)).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });
});

describe('a login the bank may have counted is skipped next time until the person clears it (kupraki, 26 Dec 2026)', () => {
  const blocksNow = (r: ReturnType<typeof rig>) => loginBlocks(r.store, [handOver], [epfoLogin('epfo-1', { loginMode: 'autofill' })], '2026-12-05', 3);

  it('the person never finished: the next run types nothing and says why; after the clear it fills again', async () => {
    const r = rig({ noPerson: true });
    const first = await r.run();
    expect(stepCodes(first)[0]).toBe('login=failed(login_unconfirmed)');
    expect(first.blockedLogins).toEqual([{ loginId: 'epfo-1', loginLabel: expect.any(String), providerName: 'EPFO', cause: 'login_failed', limit: 0 }]);
    expect((await blocksNow(r)).map((b) => b.cause)).toEqual(['login_failed']);
    const retry = await r.run({ mode: 'retry_failed', parentRunId: first.runId });
    expect(stepCodes(retry)[0]).toBe('login=skipped(login_blocked)');
    const full = await r.run({ mode: 'full' });
    expect(stepCodes(full)[0]).toBe('login=skipped(login_blocked)');
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    await clearLoginBlock(r.store, 'epfo-1', '2026-12-05', r.clock.now());
    expect(await blocksNow(r)).toEqual([]);
    person(r.clock, r.host);
    const again = await r.run({ mode: 'full' });
    expect(stepCodes(again)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password, SEL.username, SEL.password]);
  });

  it('a locked vault typed nothing: the next run is not blocked', async () => {
    const locked: SecretResolver = { resolve: async () => Promise.reject(new SecretUnavailableError('vault_locked')) };
    const r = rig({ secrets: locked, noPerson: true });
    const first = await r.run();
    expect(stepCodes(first)[0]).toBe('login=failed(vault_locked)');
    expect(first.blockedLogins).toEqual([]);
    expect(await blocksNow(r)).toEqual([]);
  });

  it('a run the person stopped is not a failed login: the next run is not blocked', async () => {
    const r = rig({ noPerson: true });
    const ac = new AbortController();
    void r.clock.sleep(30_000).then(() => ac.abort());
    const first = await r.run({ signal: ac.signal });
    expect(stepCodes(first)[0]).toMatch(/cancelled/);
    expect(first.blockedLogins).toEqual([]);
    expect(await blocksNow(r)).toEqual([]);
  });

  it('a security prompt is a failed login too: capped at typing and skipped next time until cleared', async () => {
    const r = rig({ landing: SECURITY_URL });
    const first = await r.run();
    expect(stepCodes(first)[0]).toBe('login=failed(security_prompt)');
    expect(first.blockedLogins.map((b) => b.cause)).toEqual(['login_failed']);
  });
});
