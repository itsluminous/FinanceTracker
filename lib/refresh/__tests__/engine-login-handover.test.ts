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
import { FakeHost, fixedSecrets, type FakePage } from '../testing/fake-host';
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

function host(clock: FakeClock, secrets: SecretResolver = SAVED, o: { sessionOpen?: boolean; loginHtml?: string } = {}): FakeHost {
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

function rig(o: { adapter?: ProviderAdapter; mode?: LoginMode; secrets?: SecretResolver; sessionOpen?: boolean; loginHtml?: string; landing?: string; noPerson?: boolean } = {}) {
  const r = adapterRig({
    adapter: o.adapter ?? handOver,
    host: (c) => host(c, o.secrets, o),
    logins: [epfoLogin('epfo-1', { loginMode: o.mode ?? 'autofill' })],
  });
  if (!o.noPerson) person(r.clock, r.host, o.landing);
  return r;
}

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
    // The person is told the login is filled and to finish it on the page.
    expect(r.events.some((e) => e.type === 'needs_user' && e.kind === 'login' && e.loginHelp === 'tap_login')).toBe(true);
    // The values never reached the log: only [redacted] markers.
    expect(JSON.stringify(r.host.log)).not.toContain('made-up-pass');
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
