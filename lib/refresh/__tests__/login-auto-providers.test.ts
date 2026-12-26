/**
 * "Fully automatic" for every provider whose reader can do each sign-in step (pf-full-auto-all):
 * the app types every saved field, taps each sign-in button, asks each CAPTCHA and OTP in the app,
 * types the answer (one digit per box, or on the site's own keypad) and taps Submit, as
 * BankrollTracker does. Each provider runs on its hand-written pages (made-up values, its
 * __fixtures__ folder) and a fake host that plays the site's answers. No browser and no network.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ProviderAdapter } from '../adapter';
import { blocksNextRun } from '../attempts';
import type { FakeClock } from '../clock';
import { adapterRig, fills } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets, type FakeHostConfig, type FakePage, type Transition } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import type { Answer } from '../testing/scenario';
import type { LoginTarget } from '../types';
import { SecretUnavailableError, type SecretResolver } from '../secrets';
import { PageDialogError } from '../host';
import { epfoAdapter } from '../adapters/epfo';
import { EPFO, EPFO_FIXTURES, epfoHost, epfoLogin, SEL as EPFO_SEL } from '../testing/epfo-scenario';
import { sbiAdapter } from '../adapters/sbi';
import { SBI, SBI_FIXTURES, sbiHost, sbiLogin, SEL as SBI_SEL } from '../testing/sbi-scenario';
import { canaraAdapter } from '../adapters/canara';
import { CANARA, CANARA_FIXTURES, canaraHost, canaraLogin, SEL as CANARA_SEL } from '../testing/canara-scenario';
import { zerodhaAdapter } from '../adapters/zerodha';
import { KITE, ZERODHA_FIXTURES, zerodhaHost, zerodhaLogin, SEL as ZERODHA_SEL } from '../testing/zerodha-scenario';
import { proteanAdapter } from '../adapters/protean';
import { PROTEAN, proteanHost, proteanLogin, SEL as PROTEAN_SEL } from '../testing/protean-scenario';
import { tataAiaAdapter, TATA_AIA_SEL } from '../adapters/tata-aia';
import { growwAdapter } from '../adapters/groww';
import { GROWW, GROWW_FIXTURES, growwHost, growwLogin, SEL as GROWW_SEL } from '../testing/groww-scenario';

blockNetwork();

/** Made-up values only. Each login's vault holds these. */
const VAULT = { username: 'made-up-user', password: '4826', login_password: 'made-up-login-pass', date_of_birth: '01/01/2000' };
const OTP = '357913';

/** The fake host's own config, to add the pages and answers a fully automatic sign-in needs. */
type Cfg = { pages: Record<string, FakePage>; clicks?: Record<string, Record<string, Transition>>; fills?: Record<string, Record<string, Transition>>; keypads?: Record<string, Transition> };
function extend(h: FakeHost, add: { pages?: Record<string, FakePage>; clicks?: Cfg['clicks']; fills?: Cfg['fills']; keypads?: Cfg['keypads'] }): FakeHost {
  const cfg = (h as unknown as { cfg: Cfg & FakeHostConfig }).cfg;
  Object.assign(cfg.pages, add.pages ?? {});
  for (const [url, rules] of Object.entries(add.clicks ?? {})) cfg.clicks = { ...cfg.clicks, [url]: { ...cfg.clicks?.[url], ...rules } };
  for (const [url, rules] of Object.entries(add.fills ?? {})) cfg.fills = { ...cfg.fills, [url]: { ...cfg.fills?.[url], ...rules } };
  if (add.keypads) cfg.keypads = { ...cfg.keypads, ...add.keypads };
  (h as unknown as { cfg: { secrets: unknown } }).cfg.secrets = fixedSecrets({ [LOGIN_ID]: VAULT });
  return h;
}
const LOGIN_ID = 'auto-1';

/** A transition taken only when each box holds its digit of the OTP, in order. */
const whenBoxes = (boxes: readonly string[], then: Transition): Transition => ({
  decide: (f) => (boxes.every((b, i) => f.get(b) === OTP[i]) ? (then as { goto: string }) : null),
});

/** The selectors clicked on any of `urls` (the sign-in pages), in order. */
const clicksOn = (h: FakeHost, ...urls: string[]) => h.log.filter((a) => a.op === 'click' && urls.includes((a as { url: string }).url)).map((a) => (a as { selector: string }).selector);

function run(adapter: ProviderAdapter, login: LoginTarget, host: (clock: FakeClock) => FakeHost, answers: Answer[], person?: (clock: FakeClock, h: FakeHost) => void) {
  const r = adapterRig({ adapter, host, logins: [login], answers });
  person?.(r.clock, r.host);
  return r;
}

/** Nothing the vault holds reached the log, the events or what was saved: only [redacted]. */
function noSecretLeaked(r: ReturnType<typeof run>): void {
  for (const where of [r.host.log, r.events, r.sink.saves]) {
    const text = JSON.stringify(where);
    for (const v of [VAULT.username, VAULT.login_password, VAULT.date_of_birth]) expect(text).not.toContain(v);
    // The PIN is digits: never as a value of its own.
    expect(text).not.toContain(`"${VAULT.password}"`);
  }
}

// ---- EPFO -----------------------------------------------------------------------------------

const epfoRead = (rel: string) => fs.readFileSync(path.join(EPFO_FIXTURES, rel), 'utf8');
const EPFO_OTP = epfoRead('synthetic/passbook-login-otp.html');
const EPFO_BOXES = (epfoAdapter.otpForm(
  { url: EPFO.login, title: '', doc: new DOMParser().parseFromString(EPFO_OTP, 'text/html') } as never,
  { view: 'otp', layout: 'desktop' },
)?.boxes ?? []) as string[];

function epfoAutoHost(clock: FakeClock, after: Transition = { goto: EPFO.home }): FakeHost {
  return extend(epfoHost(clock), {
    pages: {
      // The OTP modal drawn over the sign-in page (same load), its boxes opened one by one by EPFO's
      // script as each is typed, then Verify enabled once all six hold a digit.
      'epfo:otp': { html: EPFO_OTP, title: 'EPFO | Member Passbook' },
      'epfo:otp-open': { html: EPFO_OTP.replace(/ disabled=""/g, ''), title: 'EPFO | Member Passbook' },
      'epfo:otp-ready': { html: EPFO_OTP.replace(/ disabled=""/g, '').replace(' disabled="disabled"', ''), title: 'EPFO | Member Passbook' },
      [`${EPFO.login}?fx=unknown`]: { html: epfoRead('desktop/unknown.html'), title: 'EPFO' },
    },
    clicks: { [EPFO.login]: { [EPFO_SEL.loginSubmit]: after, [EPFO_SEL.otpVerify]: whenBoxes(EPFO_BOXES, { goto: EPFO.home }) } },
    fills: { [EPFO.login]: { [EPFO_BOXES[0]]: { morph: 'epfo:otp-open' }, [EPFO_BOXES[5]]: { morph: 'epfo:otp-ready' } } },
  });
}

describe('EPFO, fully automatic', () => {
  it('types the UAN and password, asks the CAPTCHA and the OTP in the app, types the OTP one digit per box, taps Sign In and Verify, and reads', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { morph: 'epfo:otp' }), [{ value: 'AB12CD' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.events.find((e) => e.type === 'login_mode')).toMatchObject({ requested: 'auto', used: 'auto' });
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    // The CAPTCHA's picture is copied from the page into the app.
    expect(r.prompter.requests[0].image).toBeDefined();
    expect(fills(r.host)).toEqual([EPFO_SEL.username, EPFO_SEL.password, EPFO_SEL.captchaInput, ...EPFO_BOXES]);
    // Sign In once, then Verify once (Verify answered only with each digit in its own box).
    expect(clicksOn(r.host, EPFO.login)).toEqual([EPFO_SEL.loginSubmit, EPFO_SEL.otpVerify]);
    noSecretLeaked(r);
  });

  it('a page it does not know after Sign In stops the login there: no second tap, login_unconfirmed (the password was sent), and the next run skips the login', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { goto: `${EPFO.login}?fx=unknown` }), [{ value: 'AB12CD' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(clicksOn(r.host, EPFO.login)).toEqual([EPFO_SEL.loginSubmit]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
    expect(blocksNextRun('login_unconfirmed')).toBe(true);
    // The same stop before anything was typed does not block (the late-page tests).
    expect(blocksNextRun('layout_changed')).toBe(false);
  });

  it('the sign-in form shown again after Sign In is a refusal: nothing is typed or tapped again', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { goto: EPFO.loggedOut }), [{ value: 'AB12CD' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_rejected)');
    expect(clicksOn(r.host, EPFO.login)).toEqual([EPFO_SEL.loginSubmit]);
    expect(fills(r.host)).toEqual([EPFO_SEL.username, EPFO_SEL.password, EPFO_SEL.captchaInput]);
  });

  it('an OTP of the wrong length for the boxes is asked again, never typed', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { morph: 'epfo:otp' }), [{ value: 'AB12CD' }, { value: '35791' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp', 'otp']);
    expect(fills(r.host).filter((s) => EPFO_BOXES.includes(s))).toEqual(EPFO_BOXES);
  });

  // An adapter whose OTP form declares something the engine cannot type stops the step. Nothing is asked or typed.
  const TEN = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => `#k${d}`);
  const bad: Array<[string, Record<string, unknown>]> = [
    ['one box', { boxes: [EPFO_BOXES[0]] }],
    ['13 boxes', { boxes: Array.from({ length: 13 }, (_, i) => `#b${i}`) }],
    ['an empty box selector', { boxes: [...EPFO_BOXES.slice(0, 5), ''] }],
    ['a keypad of nine keys', { boxes: undefined, keys: TEN.slice(0, 9) }],
    ['a keypad with a repeated key', { boxes: undefined, keys: [...TEN.slice(0, 9), TEN[0]] }],
    ['boxes and a keypad together', { keys: TEN }],
    ['an empty blocker list', { blockers: [] }],
    ['an empty blocker selector', { blockers: [''] }],
  ];
  it.each(bad)('an OTP form with %s stops the login: login_unconfirmed (the password was sent), the OTP never asked', async (_name, change) => {
    const adapter: ProviderAdapter = { ...epfoAdapter, otpForm: (page, c) => {
      const f = epfoAdapter.otpForm(page, c);
      return f ? ({ ...f, ...change } as typeof f) : f;
    } };
    const r = run(adapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { morph: 'epfo:otp' }), [{ value: 'AB12CD' }, { value: OTP }]);
    const summary = await r.run();
    // The password was sent before the OTP step (kupraki, 26 Dec 2026): login_unconfirmed, which blocks.
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
    expect(fills(r.host).some((s) => EPFO_BOXES.includes(s))).toBe(false);
    expect(clicksOn(r.host, EPFO.login)).toEqual([EPFO_SEL.loginSubmit]);
  });

  it("an OTP form's own blocker list replaces the adapter's list, so the OTP dialog it lets through does not stop the boxes", async () => {
    // The adapter's own list matches EPFO's OTP dialog: with it, the first box would be refused.
    const adapter: ProviderAdapter = { ...epfoAdapter, otpForm: (page, c) => {
      const f = epfoAdapter.otpForm(page, c);
      return f ? { ...f, blockers: ['#made-up-not-on-page'] } : f;
    } };
    const r = run(adapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { morph: 'epfo:otp' }), [{ value: 'AB12CD' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.host.log.some((x) => x.op === 'refused')).toBe(false);
    expect(clicksOn(r.host, EPFO.login)).toEqual([EPFO_SEL.loginSubmit, EPFO_SEL.otpVerify]);
  });
});

// ---- SBI ------------------------------------------------------------------------------------

const sbiRead = (rel: string) => fs.readFileSync(path.join(SBI_FIXTURES, rel), 'utf8');
const SBI_LOGIN = sbiRead('synthetic/login.html');
const SBI_OTP = sbiRead('synthetic/login-otp.html');
const SBI_BOXES = Array.from({ length: 6 }, (_, i) => `${SBI_SEL.otpDialog} ${SBI_SEL.otpBox}:nth-of-type(${i + 1})`);

describe('SBI, fully automatic', () => {
  it('types the username and password, asks the CAPTCHA and OTP in the app, taps Login and Proceed, and reads', async () => {
    const host = (c: FakeClock) =>
      extend(sbiHost(c), {
        pages: {
          // YONO enables Login once the form is valid, and Proceed once every box holds a digit.
          'sbi:login-ready': { html: SBI_LOGIN.replace('disabled="" class="login-button-invalid"', 'class="login-button"'), title: 'YONO SBI' },
          'sbi:otp': { html: SBI_OTP, title: 'YONO SBI' },
          'sbi:otp-ready': { html: SBI_OTP.replace(/ disabled="true"/g, ''), title: 'YONO SBI' },
        },
        fills: { [SBI.login]: { [SBI_SEL.captchaInput]: { morph: 'sbi:login-ready' }, [SBI_BOXES[5]]: { morph: 'sbi:otp-ready' } } },
        clicks: { [SBI.login]: { [SBI_SEL.loginSubmit]: { morph: 'sbi:otp' }, [SBI_SEL.otpProceed]: whenBoxes(SBI_BOXES, { goto: SBI.home }) } },
      });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    expect(fills(r.host)).toEqual([SBI_SEL.username, SBI_SEL.password, SBI_SEL.captchaInput, ...SBI_BOXES]);
    expect(clicksOn(r.host, SBI.login)).toEqual([SBI_SEL.loginSubmit, SBI_SEL.otpProceed]);
    noSecretLeaked(r);
  });

  it('"Incorrect username or password" after Login is a refusal: login_rejected, one tap', async () => {
    const refused = SBI_LOGIN.replace('disabled="" class="login-button-invalid"', 'class="login-button"').replace(
      '</form>',
      '<span class="in-line-err-msg">Incorrect username or password . 2 attempts left.</span></form>',
    );
    const host = (c: FakeClock) =>
      extend(sbiHost(c), {
        pages: { 'sbi:login-ready': { html: SBI_LOGIN.replace('disabled="" class="login-button-invalid"', 'class="login-button"'), title: 'YONO SBI' }, 'sbi:refused': { html: refused, title: 'YONO SBI' } },
        fills: { [SBI.login]: { [SBI_SEL.captchaInput]: { morph: 'sbi:login-ready' } } },
        clicks: { [SBI.login]: { [SBI_SEL.loginSubmit]: { morph: 'sbi:refused' } } },
      });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_rejected)');
    expect(clicksOn(r.host, SBI.login)).toEqual([SBI_SEL.loginSubmit]);
  });
});

// ---- Canara ---------------------------------------------------------------------------------

describe('Canara, fully automatic', () => {
  it('types the user ID and password, asks the CAPTCHA and OTP in the app, taps LOGIN and Submit, and reads', async () => {
    const otpUrl = `${CANARA.login}&page=login-otp`;
    const host = (c: FakeClock) =>
      extend(canaraHost(c), {
        pages: { [otpUrl]: { html: fs.readFileSync(path.join(CANARA_FIXTURES, 'synthetic/login-otp.html'), 'utf8'), title: 'Canara Bank' } },
        clicks: {
          [CANARA.login]: { [CANARA_SEL.loginSubmit]: { goto: otpUrl } },
          [otpUrl]: { [CANARA_SEL.otpSubmit]: { decide: (f) => (f.get(CANARA_SEL.otp) === OTP ? { goto: CANARA.landing } : null) } },
        },
      });
    const r = run(canaraAdapter, canaraLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'K4M9P' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    expect(fills(r.host)).toEqual([CANARA_SEL.username, CANARA_SEL.password, CANARA_SEL.captchaInput, CANARA_SEL.otp]);
    expect(clicksOn(r.host, CANARA.login, otpUrl)).toEqual([CANARA_SEL.loginSubmit, CANARA_SEL.otpSubmit]);
    noSecretLeaked(r);
  });
});

// ---- Zerodha --------------------------------------------------------------------------------

describe('Zerodha, fully automatic', () => {
  it('types the user ID and password, taps Login, asks the 2FA code in the app, taps Continue; the person answers the Disclosures notice', async () => {
    const twofa = fs.readFileSync(path.join(ZERODHA_FIXTURES, 'mobile/twofa.html'), 'utf8');
    const host = (c: FakeClock) =>
      extend(zerodhaHost(c), {
        pages: { 'kite:twofa': { html: twofa, title: 'Kite' } },
        clicks: {
          [KITE.login]: {
            [ZERODHA_SEL.loginSubmit]: { morph: 'kite:twofa' },
            [ZERODHA_SEL.twofaSubmit]: { decide: (f) => (f.get(ZERODHA_SEL.twofaInput) === OTP ? { goto: KITE.dashboard } : null) },
          },
        },
      });
    // The person taps "I understand" on the Disclosures notice; the app never does.
    const person = (clock: FakeClock, h: FakeHost) => {
      const loop = (): void => {
        void clock.sleep(5_000).then(() => {
          if (h.currentUrl === KITE.dashboard && h.userClick('dialog.risk-disclosure-modal-modal button.button-blue')) return;
          loop();
        });
      };
      loop();
    };
    const r = run(zerodhaAdapter, zerodhaLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: OTP }], person);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['otp']);
    expect(fills(r.host)).toEqual([ZERODHA_SEL.username, ZERODHA_SEL.password, ZERODHA_SEL.twofaInput]);
    expect(clicksOn(r.host, KITE.login)).toEqual([ZERODHA_SEL.loginSubmit, ZERODHA_SEL.twofaSubmit]);
    expect(r.host.log.some((a) => a.op === 'click' && (a as { selector: string }).selector.includes('risk-disclosure'))).toBe(false);
    noSecretLeaked(r);
  });
});

// ---- Protean CRA ----------------------------------------------------------------------------

describe('Protean CRA, fully automatic', () => {
  it('ticks the terms box once, types the PRAN and password, asks the CAPTCHA in the app, taps Submit, and reads', async () => {
    const host = (c: FakeClock) =>
      extend(proteanHost(c), {
        clicks: {
          [PROTEAN.login]: {
            // The post goes through only with the CAPTCHA typed; the box was ticked before (see below).
            [PROTEAN_SEL.loginSubmit]: { decide: (f) => (f.get(PROTEAN_SEL.captchaInput) === 'Q7W2' ? { goto: PROTEAN.landing } : null) },
          },
        },
      });
    const r = run(proteanAdapter, proteanLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'Q7W2' }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
    expect(fills(r.host)).toEqual([PROTEAN_SEL.username, PROTEAN_SEL.password, PROTEAN_SEL.captchaInput]);
    // The terms box first (once), then Submit.
    expect(clicksOn(r.host, PROTEAN.login)).toEqual([PROTEAN_SEL.terms, PROTEAN_SEL.loginSubmit]);
    noSecretLeaked(r);
  });

  it('ticks nothing in autofill or typing: the box stays the person\'s', async () => {
    for (const loginMode of ['autofill', 'user_types'] as const) {
      const r = run(proteanAdapter, proteanLogin(LOGIN_ID, { loginMode }), (c) => extend(proteanHost(c), {}), [], (clock, h) =>
        void clock.sleep(20_000).then(() => h.userNavigate(PROTEAN.landing)),
      );
      await r.run();
      expect(clicksOn(r.host, PROTEAN.login)).toEqual([]);
    }
  });
});

// ---- Tata AIA Life --------------------------------------------------------------------------

const TATA = { login: 'https://myinsurance.tataaia.com/portfolio/login', dashboard: 'https://myinsurance.tataaia.com/portfolio/policy/dashboard' };
const tataRead = (file: string) => fs.readFileSync(path.join(__dirname, '../__fixtures__/tata-aia/mobile', file), 'utf8');
const TATA_OTP = tataRead('otp.html');
const TATA_BOXES = Array.from({ length: 6 }, (_, i) => `${TATA_AIA_SEL.otpBox}:nth-of-type(${i + 1})`);

function tataHost(clock: FakeClock, afterLogin: Transition): FakeHost {
  const page = (html: string): FakePage => ({ html, title: 'Tata AIA Life Insurance' });
  return extend(new FakeHost({ pages: { [TATA.login]: page(tataRead('login.html')), [TATA.dashboard]: page(tataRead('dashboard.html')) }, secrets: fixedSecrets({}), clock }), {
    pages: { 'tata:otp': page(TATA_OTP), 'tata:otp-ready': page(TATA_OTP.replace(' disabled=""', '')), 'tata:refused': page(tataRead('login-error.html')) },
    fills: { [TATA.login]: { [TATA_BOXES[5]]: { morph: 'tata:otp-ready' } } },
    clicks: { [TATA.login]: { [TATA_AIA_SEL.loginSubmit]: afterLogin, [TATA_AIA_SEL.otpVerify]: whenBoxes(TATA_BOXES, { goto: TATA.dashboard }) } },
  });
}
const tataLogin = (): LoginTarget => ({ id: LOGIN_ID, provider: 'tata_aia', label: 'Tata AIA Life', loginMode: 'auto', memberId: 'member-1' });

describe('Tata AIA Life, fully automatic', () => {
  it('types the login name and the date of birth from the vault, taps Login With OTP, asks the OTP in the app, types it in six boxes, taps Verify OTP, and reads', async () => {
    const r = run(tataAiaAdapter, tataLogin(), (c) => tataHost(c, { morph: 'tata:otp' }), [{ value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['otp']);
    expect(fills(r.host)).toEqual([TATA_AIA_SEL.username, TATA_AIA_SEL.dateOfBirth, ...TATA_BOXES]);
    expect(clicksOn(r.host, TATA.login)).toEqual([TATA_AIA_SEL.loginSubmit, TATA_AIA_SEL.otpVerify]);
    noSecretLeaked(r);
  });

  it('"Entered details do not match our records" is a refusal: login_rejected, nothing asked, one tap', async () => {
    const r = run(tataAiaAdapter, tataLogin(), (c) => tataHost(c, { morph: 'tata:refused' }), []);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_rejected)');
    expect(r.prompter.requests).toEqual([]);
    expect(clicksOn(r.host, TATA.login)).toEqual([TATA_AIA_SEL.loginSubmit]);
  });
});

// ---- Groww ----------------------------------------------------------------------------------

describe('Groww, fully automatic', () => {
  const growwRead = (f: string) => fs.readFileSync(path.join(GROWW_FIXTURES, 'mobile', f), 'utf8');
  const otpUrl = `${GROWW.landing}login/device-register`;
  const pinUrl = `${GROWW.landing}login/enter`;
  const done = (step: string) => `${step} div.otpInput88Numpad div[id="numpad98Iddone"]`;
  const host = (c: FakeClock) =>
    extend(growwHost(c), {
      pages: {
        'groww:email': { html: growwRead('login-email.html'), title: 'Groww' },
        'groww:password': { html: growwRead('login-password.html'), title: 'Groww' },
        [otpUrl]: { html: growwRead('otp.html'), title: 'Groww' },
        [pinUrl]: { html: growwRead('pin.html'), title: 'Groww' },
      },
      clicks: {
        [GROWW.landing]: { [GROWW_SEL.landingLogin]: { goto: GROWW.login } },
        [GROWW.login]: {
          [GROWW_SEL.otherEmail]: { morph: 'groww:email' },
          // NEXT, then SUBMIT: the same button class, told apart by what the step holds.
          [GROWW_SEL.loginButton]: {
            decide: (f) => (f.get(GROWW_SEL.password) === VAULT.login_password ? { goto: otpUrl } : f.get(GROWW_SEL.email) === VAULT.username ? { morph: 'groww:password' } : null),
          },
        },
        [otpUrl]: { [done(GROWW_SEL.otp)]: { decide: (f) => (f.get('keypad') === OTP ? { goto: pinUrl } : null) } },
        [pinUrl]: { [done(GROWW_SEL.pin)]: { decide: (f) => (f.get('keypad') === VAULT.password ? { goto: GROWW.explore } : null) } },
      },
    });

  it('taps its sign-in buttons, types the email and login password, asks the OTP in the app and taps it on the keypad, then taps the saved PIN on the keypad', async () => {
    const r = run(growwAdapter, growwLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['otp']);
    expect(fills(r.host)).toEqual([GROWW_SEL.email, GROWW_SEL.password]);
    // Two keypad entries (the OTP, then the PIN), each logged by count only, never by key.
    expect(r.host.log.filter((a) => a.op === 'typeKeys').map((a) => (a as { count: number }).count)).toEqual([6, 4]);
    expect(clicksOn(r.host, GROWW.landing, GROWW.login, otpUrl, pinUrl)).toEqual([GROWW_SEL.landingLogin, GROWW_SEL.otherEmail, GROWW_SEL.loginButton, GROWW_SEL.loginButton, done(GROWW_SEL.otp), done(GROWW_SEL.pin)]);
    // The engine named no digit of the PIN anywhere: its events say only "Type the PIN on the keypad".
    expect(r.events.some((e) => e.type === 'action' && e.description === 'Type the PIN on the keypad')).toBe(true);
    noSecretLeaked(r);
    expect(JSON.stringify(r.events)).not.toContain('numpad98Id');
  });

  it('a login saved before the login password field existed stops at the password step: credentials_missing, nothing more typed or tapped, and the next run tries again', async () => {
    // The real vault resolver throws credentials_missing for a field with no row (vault-resolver.ts).
    const noLoginPassword = (c: FakeClock) => {
      const h = host(c);
      const { login_password: _gone, ...rest } = VAULT;
      void _gone;
      const has = fixedSecrets({ [LOGIN_ID]: rest });
      (h as unknown as { cfg: { secrets: SecretResolver } }).cfg.secrets = {
        async resolve(ref, signal) {
          if (ref.field === 'login_password') throw new SecretUnavailableError('credentials_missing');
          return has.resolve(ref, signal);
        },
      };
      return h;
    };
    const r = run(growwAdapter, growwLogin(LOGIN_ID, { loginMode: 'auto' }), noLoginPassword, [{ value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(credentials_missing)');
    expect(r.prompter.requests).toEqual([]);
    expect(fills(r.host)).toEqual([GROWW_SEL.email]);
    // NEXT on the email step only: SUBMIT is never tapped with an empty password box.
    expect(clicksOn(r.host, GROWW.landing, GROWW.login)).toEqual([GROWW_SEL.landingLogin, GROWW_SEL.otherEmail, GROWW_SEL.loginButton]);
    expect(r.host.log.some((a) => a.op === 'typeKeys')).toBe(false);
    expect(blocksNextRun('credentials_missing')).toBe(false);
    noSecretLeaked(r);
  });

  it.each(['vault_locked', 'credentials_unreadable', 'credentials_missing'] as const)('Groww: the PIN is not given by the vault (%s), after the password and the OTP were sent: that code, not blocked', async (code) => {
    const pinLocked = (c: FakeClock) => {
      const h = host(c);
      const has = fixedSecrets({ [LOGIN_ID]: VAULT });
      (h as unknown as { cfg: { secrets: SecretResolver } }).cfg.secrets = {
        async resolve(ref, signal) {
          if (ref.field === 'password') throw new SecretUnavailableError(code);
          return has.resolve(ref, signal);
        },
      };
      return h;
    };
    const r = run(growwAdapter, growwLogin(LOGIN_ID, { loginMode: 'auto' }), pinLocked, [{ value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe(`login=failed(${code})`);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['otp']);
    expect(summary.blockedLogins).toEqual([]);
  });
});

// ---- Pages a single-page app draws late (emulator run, 2026-12-26) --------------------------
//
// On the phone, SBI's and Canara's sign-in pages are their apps' empty frames for a moment after
// the load went idle, and Groww's \"Log in\" changes the route in place a moment after the tap.
// The pages here are the hand-written fixtures; only the timing is the phone's.

/** Draws `url`'s page only `afterMs` after its load: until then the window shows `shell`. */
function drawsLate(h: FakeHost, url: string, shell: string, afterMs: number): FakeHost {
  const cfg = (h as unknown as { cfg: FakeHostConfig }).cfg;
  cfg.pages[`late:${url}`] = { html: shell, title: '' };
  cfg.drawsLate = { ...cfg.drawsLate, [url]: { shell: `late:${url}`, afterMs } };
  return h;
}

const SBI_SHELL = '<!DOCTYPE html><html><head></head><body><app-root></app-root></body></html>';
// Tata AIA's Next.js sign-in route before its form is drawn: the route alone reads as the sign-in page.
const TATA_SHELL = '<!DOCTYPE html><html><head></head><body><div id="__next"></div></body></html>';
const CANARA_SHELL = '<!DOCTYPE html><html><head></head><body class="ANON"><div id="globalBody"></div></body></html>';

function sbiAutoHost(c: FakeClock): FakeHost {
  return extend(sbiHost(c), {
    pages: {
      'sbi:login-ready': { html: SBI_LOGIN.replace('disabled="" class="login-button-invalid"', 'class="login-button"'), title: 'YONO SBI' },
      'sbi:otp': { html: SBI_OTP, title: 'YONO SBI' },
      'sbi:otp-ready': { html: SBI_OTP.replace(/ disabled="true"/g, ''), title: 'YONO SBI' },
    },
    fills: { [SBI.login]: { [SBI_SEL.captchaInput]: { morph: 'sbi:login-ready' }, [SBI_BOXES[5]]: { morph: 'sbi:otp-ready' } } },
    clicks: { [SBI.login]: { [SBI_SEL.loginSubmit]: { morph: 'sbi:otp' }, [SBI_SEL.otpProceed]: whenBoxes(SBI_BOXES, { goto: SBI.home }) } },
  });
}

function canaraAutoHost(c: FakeClock): FakeHost {
  const otpUrl = `${CANARA.login}&page=login-otp`;
  return extend(canaraHost(c), {
    pages: { [otpUrl]: { html: fs.readFileSync(path.join(CANARA_FIXTURES, 'synthetic/login-otp.html'), 'utf8'), title: 'Canara Bank' } },
    clicks: {
      [CANARA.login]: { [CANARA_SEL.loginSubmit]: { goto: otpUrl } },
      [otpUrl]: { [CANARA_SEL.otpSubmit]: { decide: (f) => (f.get(CANARA_SEL.otp) === OTP ? { goto: CANARA.landing } : null) } },
    },
  });
}

describe('a failed login blocks the next run only when the bank may have counted it (kupraki, 26 Dec 2026)', () => {
  it.each(['vault_locked', 'credentials_unreadable', 'credentials_missing'] as const)('EPFO: the person submits the sign-in form during the CAPTCHA prompt, the form shows again, and the vault cannot give a field on the app\'s try (%s): login_unconfirmed, and blocked', async (code) => {
    const host = (c: FakeClock) => {
      const h = epfoAutoHost(c);
      const has = fixedSecrets({ [LOGIN_ID]: VAULT });
      (h as unknown as { cfg: { secrets: SecretResolver } }).cfg.secrets = {
        async resolve(ref, signal) {
          if (ref.field === 'username') throw new SecretUnavailableError(code);
          return has.resolve(ref, signal);
        },
      };
      return h;
    };
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ never: true }, { value: 'AB12CD' }]);
    const watch = setInterval(() => {
      if (r.prompter.requests.length === 1) {
        clearInterval(watch);
        r.host.userSubmits(EPFO.login, 500);
      }
    }, 0);
    const summary = await r.run();
    clearInterval(watch);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'captcha']);
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(summary.blockedLogins).toHaveLength(1);
  });

  it.each(['vault_locked', 'credentials_unreadable', 'credentials_missing'] as const)('SBI: a wrong CAPTCHA after a sent try, then the vault cannot give a field on the second try (%s): login_unconfirmed, and blocked (the first try may have counted)', async (code) => {
    let usernames = 0;
    const host = (c: FakeClock) => {
      const h = extend(sbiAutoHost(c), {
        pages: { 'sbi:wrong': { html: SBI_LOGIN.replace('disabled="" class="login-button-invalid"', 'class="login-button"').replace(/(<form[^>]*>)/, '$1<span class="in-line-err-msg">Please enter the correct captcha</span>'), title: 'YONO SBI' } },
        clicks: { [SBI.login]: { [SBI_SEL.loginSubmit]: { morph: 'sbi:wrong' } } },
      });
      const has = fixedSecrets({ [LOGIN_ID]: VAULT });
      (h as unknown as { cfg: { secrets: SecretResolver } }).cfg.secrets = {
        async resolve(ref, signal) {
          if (ref.field === 'username' && ++usernames === 2) throw new SecretUnavailableError(code);
          return has.resolve(ref, signal);
        },
      };
      return h;
    };
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }, { value: 'K4M9P' }]);
    const summary = await r.run();
    expect(clicksOn(r.host, SBI.login)).toEqual([SBI_SEL.loginSubmit]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'captcha']);
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(summary.blockedLogins).toHaveLength(1);
  });

  it('EPFO: the CAPTCHA prompt skipped before anything was typed keeps user_skipped and does not block', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c), [{ skip: true }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(user_skipped)');
    expect(fills(r.host)).toEqual([]);
    expect(summary.blockedLogins).toEqual([]);
  });

  it('SBI: the page moves on by itself after the fill, before the app taps Login: login_unconfirmed, and blocked', async () => {
    const host = (c: FakeClock) =>
      extend(sbiHost(c), { fills: { [SBI.login]: { [SBI_SEL.captchaInput]: { goto: `${SBI.login}?fx=unknown` } } } });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(clicksOn(r.host, SBI.login)).toEqual([]);
    expect(summary.blockedLogins).toHaveLength(1);
  });

  it('SBI: the page changes right after the password is typed, mid-fill: login_unconfirmed, and blocked', async () => {
    const host = (c: FakeClock) =>
      extend(sbiHost(c), { fills: { [SBI.login]: { [SBI_SEL.password]: { goto: `${SBI.login}?fx=unknown` } } } });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(summary.blockedLogins).toHaveLength(1);
  });

  it('EPFO (no attempt limit): the person submits the page during the CAPTCHA prompt, then a page the reader does not know: login_unconfirmed, and the next run is blocked', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c), [{ never: true }]);
    const watch = setInterval(() => {
      if (r.prompter.requests.length === 1) {
        clearInterval(watch);
        r.host.userSubmits(`${EPFO.login}?fx=unknown`, 500);
      }
    }, 0);
    const summary = await r.run();
    clearInterval(watch);
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(summary.blockedLogins).toHaveLength(1);
  });

  it('a login the person types on the page themselves (user_types) that never finishes keeps login_timeout and does not block', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'user_types' }), (c) => epfoAutoHost(c), []);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_timeout)');
    expect(fills(r.host)).toEqual([]);
    expect(summary.blockedLogins).toEqual([]);
  });

  it('SBI: a password typed but never submitted (Login stays disabled) keeps its own code and does not block', async () => {
    // The sign-in page never enables Login, so the app's tap is refused before anything is sent.
    const host = (c: FakeClock) =>
      extend(sbiHost(c), {
        pages: { 'sbi:otp': { html: SBI_OTP, title: 'YONO SBI' } },
        clicks: { [SBI.login]: { [SBI_SEL.loginSubmit]: { morph: 'sbi:otp' } } },
      });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
    expect(fills(r.host)).toEqual([SBI_SEL.username, SBI_SEL.password, SBI_SEL.captchaInput]);
    expect(clicksOn(r.host, SBI.login)).toEqual([]);
    expect(summary.blockedLogins).toEqual([]);
    noSecretLeaked(r);
  });
});

describe('a sign-in page the bank draws late, fully automatic', () => {
  it('SBI: its empty frame 3 s after the load is waited on, then the login goes on as usual', async () => {
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 3000), [{ value: 'X7Y2Z' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(fills(r.host)).toEqual([SBI_SEL.username, SBI_SEL.password, SBI_SEL.captchaInput, ...SBI_BOXES]);
    expect(clicksOn(r.host, SBI.login)).toEqual([SBI_SEL.loginSubmit, SBI_SEL.otpProceed]);
    noSecretLeaked(r);
  });

  it('Canara: its empty frame 3 s after the load is waited on, then the login goes on as usual', async () => {
    const r = run(canaraAdapter, canaraLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => drawsLate(canaraAutoHost(c), CANARA.login, CANARA_SHELL, 3000), [{ value: 'K4M9P' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(fills(r.host)).toEqual([CANARA_SEL.username, CANARA_SEL.password, CANARA_SEL.captchaInput, CANARA_SEL.otp]);
    noSecretLeaked(r);
  });

  it('Canara: a CAPTCHA picture the site replaces while the person answers is asked again, nothing typed for the old one (emulator run 3)', async () => {
    let host: FakeHost | null = null;
    const swap = () => {
      const cfg = (host as unknown as { cfg: FakeHostConfig }).cfg;
      cfg.pages[CANARA.login] = { ...cfg.pages[CANARA.login], html: cfg.pages[CANARA.login].html.replace('base64,SYNTHETIC"', 'base64,SYNTHETIC2"') };
    };
    const r = run(canaraAdapter, canaraLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => (host = canaraAutoHost(c)), [{ value: 'K4M9P', onPage: swap }, { value: 'R2T8W' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'captcha', 'otp']);
    // One CAPTCHA typed, after the second ask (the host log keeps no values): the OTP answer reached the OTP box.
    expect(r.host.log.filter((a) => a.op === 'fill' && a.selector === CANARA_SEL.captchaInput)).toHaveLength(1);
    // The second ask says why it came, and the picture's address is in no event.
    const asks = r.events.filter((e) => e.type === 'needs_user' && e.kind === 'captcha') as Array<{ pictureChanged?: boolean }>;
    expect(asks.map((e) => e.pictureChanged === true)).toEqual([false, true]);
    expect(JSON.stringify(r.events)).not.toContain('SYNTHETIC');
    expect(fills(r.host)).toEqual([CANARA_SEL.username, CANARA_SEL.password, CANARA_SEL.captchaInput, CANARA_SEL.otp]);
    noSecretLeaked(r);
  });

  it('Canara: a CAPTCHA picture that keeps changing before each answer stops the login with nothing typed', async () => {
    let host: FakeHost | null = null;
    let n = 0;
    const swap = () => {
      const cfg = (host as unknown as { cfg: FakeHostConfig }).cfg;
      cfg.pages[CANARA.login] = { ...cfg.pages[CANARA.login], html: cfg.pages[CANARA.login].html.replace(/base64,SYNTHETIC[0-9]*"/, `base64,SYNTHETIC${++n}"`) };
    };
    const r = run(canaraAdapter, canaraLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => (host = canaraAutoHost(c)), Array.from({ length: 8 }, (_, i) => ({ value: `A${i}B${i}C`, onPage: swap })));
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(captcha_changed)');
    expect(blocksNextRun('captcha_changed')).toBe(false);
    expect(r.prompter.requests).toHaveLength(3);
    expect(fills(r.host)).toEqual([]);
    expect(clicksOn(r.host, CANARA.login)).toEqual([]);
  });

  it('a frame that never draws a sign-in form still stops the login as layout_changed, with nothing typed or tapped', async () => {
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 10 * 60 * 1000), []);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
    expect(fills(r.host)).toEqual([]);
    expect(r.host.log.some((a) => a.op === 'click')).toBe(false);
    expect(r.prompter.requests).toEqual([]);
    // Bounded by the 20 s wait for a late page, not the whole 5-minute login window.
    expect(r.clock.now() - start).toBeLessThan(30_000);
  });

  it('a page the reader does not know after the password was typed, before the CAPTCHA, stops at once: one CAPTCHA asked, nothing tapped, and login_unconfirmed since the page moved with the password in (review R1-1)', async () => {
    // SBI has no attempt limit, so no password count is kept: the guard must see the typing itself.
    const host = (c: FakeClock) =>
      extend(sbiAutoHost(c), { pages: { 'sbi:odd': { html: SBI_SHELL, title: '' } }, fills: { [SBI.login]: { [SBI_SEL.password]: { morph: 'sbi:odd' } } } });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }, { value: 'X7Y2Z' }]);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(r.prompter.requests.length).toBeLessThanOrEqual(1);
    expect(r.host.log.some((a) => a.op === 'click')).toBe(false);
    expect(r.clock.now() - start).toBeLessThan(15_000);
  });

  it('a frame whose markup changes on every poll does not use up the step: the login goes on once the form is drawn (review R1-2)', async () => {
    const host = (c: FakeClock) => {
      const h = drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 19_000);
      // A loader in the frame that changes the markup on every read.
      let n = 0;
      const cfg = (h as unknown as { cfg: FakeHostConfig }).cfg;
      h.onSnapshot = () => {
        cfg.pages[`late:${SBI.login}`] = { html: SBI_SHELL.replace('<app-root></app-root>', `<app-root><div class="loader-${++n}"></div></app-root>`), title: '' };
      };
      return h;
    };
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
  });

  it('a form drawn in two stages (the CAPTCHA a poll later) is filled only once whole: the CAPTCHA is asked and typed (review R2-2)', async () => {
    // SBI's form without its CAPTCHA: the username, password and Login, but no CAPTCHA field or picture yet.
    const noCaptcha = SBI_LOGIN.replace(/<img[^>]*alt="captcha"[^>]*>/, '').replace(/<input[^>]*aria-label="enterCaptchaLabel"[^>]*>/, '');
    const host = (c: FakeClock) => {
      const h = drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 3000);
      const cfg = (h as unknown as { cfg: FakeHostConfig }).cfg;
      // 3 s: the form without its CAPTCHA, for less than one poll; 3.6 s: the whole form.
      void c.sleep(3000).then(() => {
        cfg.pages[`late:${SBI.login}`] = { html: noCaptcha, title: '' };
      });
      cfg.drawsLate = { [SBI.login]: { shell: `late:${SBI.login}`, afterMs: 3600 } };
      return h;
    };
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha', 'otp']);
    expect(fills(r.host).slice(0, 3)).toEqual([SBI_SEL.username, SBI_SEL.password, SBI_SEL.captchaInput]);
  });

  it('a provider with no CAPTCHA and no attempt limit: an unknown page after the first field was typed stops at once, the next field never typed (review R2-2)', async () => {
    const adapter: ProviderAdapter = {
      ...sbiAdapter,
      loginForm: (p, c) => {
        const f = sbiAdapter.loginForm(p, c);
        if (f) delete f.captcha;
        return f;
      },
    };
    const host = (c: FakeClock) => extend(sbiAutoHost(c), { pages: { 'sbi:odd': { html: SBI_SHELL, title: '' } }, fills: { [SBI.login]: { [SBI_SEL.username]: { morph: 'sbi:odd' } } } });
    const r = run(adapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, []);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
    expect(fills(r.host)).toEqual([SBI_SEL.username]);
    expect(r.clock.now() - start).toBeLessThan(15_000);
  });

  /** An SBI frame that never draws; at `atMs` the window does `then` (review round 3 tests). */
  function sbiFrameThen(atMs: number, then: (h: FakeHost, cfg: FakeHostConfig) => void) {
    return (c: FakeClock) => {
      const h = drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 10 * 60 * 1000);
      const cfg = (h as unknown as { cfg: FakeHostConfig }).cfg;
      void c.sleep(atMs).then(() => then(h, cfg));
      return h;
    };
  }

  it('the bank\'s maintenance page during the wait ends the login as provider_maintenance, not layout_changed (review R3-S1)', async () => {
    const host = sbiFrameThen(5000, (h) => {
      const w = (h as unknown as { wins: Array<{ maintenance: boolean }> }).wins[0];
      w.maintenance = true;
    });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, []);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(provider_maintenance)');
    expect(fills(r.host)).toEqual([]);
    expect(r.clock.now() - start).toBeLessThan(10_000);
  });

  it('a dialog the bank shows during the wait ends the login as page_dialog (review R3-S1)', async () => {
    const host = sbiFrameThen(5000, (h) => {
      h.snapshot = async () => {
        throw new PageDialogError();
      };
    });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, []);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(page_dialog)');
    expect(r.clock.now() - start).toBeLessThan(10_000);
  });

  it('a transient host error during the wait does not end it: the form drawn a second later is filled (review R3-S2)', async () => {
    const host = (c: FakeClock) => {
      const h = drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 3000);
      const snap = h.snapshot.bind(h);
      let failed = false;
      const t0 = c.now();
      h.snapshot = async (signal) => {
        if (!failed && c.now() - t0 >= 2000) {
          failed = true;
          throw new Error('bridge hiccup');
        }
        return snap(signal);
      };
      return h;
    };
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
  });

  it('a form first drawn on the last poll before the 20 s bound is still used (review R3-S2)', async () => {
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 19_500), [{ value: 'X7Y2Z' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
  });

  it('a locked notice drawn in place during the wait ends the login as locked within about a poll (review R3-S2)', async () => {
    const locked = SBI_LOGIN.replace('</form>', '<span class="in-line-err-msg">Your account is locked.</span></form>');
    const adapter: ProviderAdapter = {
      ...sbiAdapter,
      classify: (p) => {
        const c = sbiAdapter.classify(p);
        return p.doc.querySelector('span.in-line-err-msg') ? { ...c, notice: 'locked' } : c;
      },
    };
    const host = sbiFrameThen(5000, (_h, cfg) => {
      cfg.pages[`late:${SBI.login}`] = { html: locked, title: '' };
    });
    const r = run(adapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, []);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(locked)');
    expect(fills(r.host)).toEqual([]);
    expect(r.clock.now() - start).toBeLessThan(5_800);
  });

  it('a security prompt drawn in place during the wait stops the login as security_prompt (review R2-1)', async () => {
    const prompt = fs.readFileSync(path.join(SBI_FIXTURES, 'desktop/security-prompt.html'), 'utf8');
    const host = (c: FakeClock) => {
      const h = drawsLate(sbiAutoHost(c), SBI.login, SBI_SHELL, 10 * 60 * 1000);
      const cfg = (h as unknown as { cfg: FakeHostConfig }).cfg;
      void c.sleep(5000).then(() => {
        cfg.pages[`late:${SBI.login}`] = { html: prompt, title: '' };
      });
      return h;
    };
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, []);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(security_prompt)');
    expect(fills(r.host)).toEqual([]);
  });

  it('a page the reader does not know after the password went in still stops at once: no wait, no second tap', async () => {
    // After Login the bank shows a page the reader does not know on the sign-in address.
    const host = (c: FakeClock) => extend(sbiAutoHost(c), { pages: { 'sbi:odd': { html: SBI_SHELL, title: '' } }, clicks: { [SBI.login]: { [SBI_SEL.loginSubmit]: { morph: 'sbi:odd' } } } });
    const r = run(sbiAdapter, sbiLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: 'X7Y2Z' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(clicksOn(r.host, SBI.login)).toEqual([SBI_SEL.loginSubmit]);
  });

  it('Tata AIA: its sign-in route before the form is drawn is waited on, then the login goes on as usual (emulator run 3)', async () => {
    // The route reads as the sign-in page at once; the form is drawn about 3 s later.
    const r = run(tataAiaAdapter, tataLogin(), (c) => drawsLate(tataHost(c, { morph: 'tata:otp' }), TATA.login, TATA_SHELL, 3000), [{ value: OTP }]);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([TATA_AIA_SEL.username, TATA_AIA_SEL.dateOfBirth, ...TATA_BOXES]);
    expect(r.clock.now() - start).toBeLessThan(60_000);
    noSecretLeaked(r);
  });

  it('Tata AIA: a sign-in route whose form never shows still stops as layout_changed, with nothing typed or tapped, within the bound', async () => {
    const r = run(tataAiaAdapter, tataLogin(), (c) => drawsLate(tataHost(c, { morph: 'tata:otp' }), TATA.login, TATA_SHELL, 10 * 60 * 1000), []);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
    expect(fills(r.host)).toEqual([]);
    expect(clicksOn(r.host, TATA.login)).toEqual([]);
    expect(r.clock.now() - start).toBeLessThan(30_000);
  });

});

describe('Groww, a route change the site makes a moment after Log in', () => {
  it('asks the OTP in the app when SUBMIT changes the route in place and the keypad draws later (review R1-3)', async () => {
    const growwRead = (f: string) => fs.readFileSync(path.join(GROWW_FIXTURES, 'mobile', f), 'utf8');
    const otpUrl = `${GROWW.landing}login/device-register`;
    const pinUrl = `${GROWW.landing}login/enter`;
    const done = (step: string) => `${step} div.otpInput88Numpad div[id="numpad98Iddone"]`;
    const host = (c: FakeClock) => {
      const h = extend(growwHost(c), {
        pages: {
          'groww:email': { html: growwRead('login-email.html'), title: 'Groww' },
          'groww:password': { html: growwRead('login-password.html'), title: 'Groww' },
          [otpUrl]: { html: growwRead('otp.html'), title: 'Groww' },
          [pinUrl]: { html: growwRead('pin.html'), title: 'Groww' },
          'groww:otp-frame': { html: '<!DOCTYPE html><html><body><div id="__next"><div class="lils382Box"></div></div></body></html>', title: 'Groww' },
        },
        clicks: {
          [GROWW.landing]: { [GROWW_SEL.landingLogin]: { goto: GROWW.login } },
          [GROWW.login]: {
            [GROWW_SEL.otherEmail]: { morph: 'groww:email' },
            [GROWW_SEL.loginButton]: {
              decide: (f) => (f.get(GROWW_SEL.password) === VAULT.login_password ? { morph: 'groww:route-otp' } : f.get(GROWW_SEL.email) === VAULT.username ? { morph: 'groww:password' } : null),
            },
          },
          [otpUrl]: { [done(GROWW_SEL.otp)]: { decide: (f) => (f.get('keypad') === OTP ? { goto: pinUrl } : null) } },
          [pinUrl]: { [done(GROWW_SEL.pin)]: { decide: (f) => (f.get('keypad') === VAULT.password ? { goto: GROWW.explore } : null) } },
        },
      });
      // SUBMIT: the route changes in place to the OTP step at once, an empty frame first, its keypad 8 s later.
      const click = h.click.bind(h);
      h.click = async (selector, guard, signal) => {
        const before = h.currentUrl;
        await click(selector, guard, signal);
        const w = (h as unknown as { wins: Array<{ url: string; content: string | null; loadId: string }> }).wins.find((x) => x.url === before);
        if (w && w.content === 'groww:route-otp') {
          w.url = otpUrl;
          w.content = 'groww:otp-frame';
          const loaded = w.loadId;
          void c.sleep(8000).then(() => {
            if (w.loadId === loaded) w.content = null;
          });
        }
      };
      return h;
    };
    const r = run(growwAdapter, growwLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: OTP }]);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['otp']);
    expect(r.clock.now() - start).toBeLessThan(60_000);
  });

  it('taps "Use other email ID" once /login is drawn, instead of waiting for the person', async () => {
    const growwRead = (f: string) => fs.readFileSync(path.join(GROWW_FIXTURES, 'mobile', f), 'utf8');
    const otpUrl = `${GROWW.landing}login/device-register`;
    const pinUrl = `${GROWW.landing}login/enter`;
    const done = (step: string) => `${step} div.otpInput88Numpad div[id="numpad98Iddone"]`;
    const host = (c: FakeClock) =>
      extend(growwHost(c), {
        pages: {
          'groww:email': { html: growwRead('login-email.html'), title: 'Groww' },
          'groww:password': { html: growwRead('login-password.html'), title: 'Groww' },
          [otpUrl]: { html: growwRead('otp.html'), title: 'Groww' },
          [pinUrl]: { html: growwRead('pin.html'), title: 'Groww' },
        },
        clicks: {
          // Next.js: the address and the page change in place 1.5 s after the tap (no new document).
          [GROWW.landing]: { [GROWW_SEL.landingLogin]: { route: GROWW.login, afterMs: 1500 } },
          [GROWW.login]: {
            [GROWW_SEL.otherEmail]: { morph: 'groww:email' },
            [GROWW_SEL.loginButton]: {
              decide: (f) => (f.get(GROWW_SEL.password) === VAULT.login_password ? { goto: otpUrl } : f.get(GROWW_SEL.email) === VAULT.username ? { morph: 'groww:password' } : null),
            },
          },
          [otpUrl]: { [done(GROWW_SEL.otp)]: { decide: (f) => (f.get('keypad') === OTP ? { goto: pinUrl } : null) } },
          [pinUrl]: { [done(GROWW_SEL.pin)]: { decide: (f) => (f.get('keypad') === VAULT.password ? { goto: GROWW.explore } : null) } },
        },
      });
    const r = run(growwAdapter, growwLogin(LOGIN_ID, { loginMode: 'auto' }), host, [{ value: OTP }]);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(clicksOn(r.host, GROWW.landing, GROWW.login, otpUrl, pinUrl)).toEqual([GROWW_SEL.landingLogin, GROWW_SEL.otherEmail, GROWW_SEL.loginButton, GROWW_SEL.loginButton, done(GROWW_SEL.otp), done(GROWW_SEL.pin)]);
    // NEXT draws the password step in place: the app goes on once it is there, not after the
    // 30 s it gives a submit to answer (review R2, observation; the first rc.2 run took 39 s here).
    expect(r.clock.now() - start).toBeLessThan(25_000);
    noSecretLeaked(r);
  });
});
