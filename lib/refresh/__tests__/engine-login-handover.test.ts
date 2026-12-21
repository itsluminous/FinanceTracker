/**
 * The engine's hand-over login (ProviderAdapter.handsOverAfterFill): in autofill the app types the
 * saved fields once, then the person does the rest on the provider's page and the engine waits on
 * the native URL as in user_types. Shown with EPFO's adapter on its hand-written pages (made-up
 * values, __fixtures__/epfo) and a fake host. No browser and no network.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ProviderAdapter } from '../adapter';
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

  it('is used for auto too: a hand-over provider never taps its Login (run as autofill)', async () => {
    const r = rig({ adapter: { ...handOver, maxLoginMode: 'auto' }, mode: 'auto' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.events.find((e) => e.type === 'login_mode')).toMatchObject({ requested: 'auto', used: 'autofill' });
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(loginPageClicks(r.host)).toBe(0);
    expect(r.prompter.requests).toEqual([]);
  });

  it('a login form that never shows: nothing typed, the person types the login and it still finishes', async () => {
    const r = rig({ loginHtml: read('synthetic/passbook-logged-out.html').replace(/id="username"/g, 'id="not-the-field"') });
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
  });

  it('a sign-in page with no form the app can fill: it looks three times, types nothing, and tells the person to type the login', async () => {
    const r = rig({ loginHtml: LOGIN_HTML.replace('id="password"', 'id="not-the-password"') });
    const summary = await r.run();
    expect(fills(r.host)).toEqual([]);
    expect(loginHints(r)).toEqual(['handover_wait', 'handover_not_filled']);
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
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

  it('the person never finishes: login_timeout, the login typed once and never again', async () => {
    const r = rig({ noPerson: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(login_timeout)', 'read:holdings=skipped(login_failed)']);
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
