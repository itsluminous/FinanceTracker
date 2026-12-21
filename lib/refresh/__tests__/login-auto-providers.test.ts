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

  it('a page it does not know after Sign In stops the login there: no second tap, layout_changed, and the next run skips the login', async () => {
    const r = run(epfoAdapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { goto: `${EPFO.login}?fx=unknown` }), [{ value: 'AB12CD' }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
    expect(clicksOn(r.host, EPFO.login)).toEqual([EPFO_SEL.loginSubmit]);
    expect(r.prompter.requests.map((q) => q.kind)).toEqual(['captcha']);
    expect(blocksNextRun('layout_changed')).toBe(true);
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
  it.each(bad)('an OTP form with %s stops the login: layout_changed, the OTP never asked', async (_name, change) => {
    const adapter: ProviderAdapter = { ...epfoAdapter, otpForm: (page, c) => {
      const f = epfoAdapter.otpForm(page, c);
      return f ? ({ ...f, ...change } as typeof f) : f;
    } };
    const r = run(adapter, epfoLogin(LOGIN_ID, { loginMode: 'auto' }), (c) => epfoAutoHost(c, { morph: 'epfo:otp' }), [{ value: 'AB12CD' }, { value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(layout_changed)');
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

  it('a login saved before the login password field existed stops at the password step: credentials_unreadable, nothing more typed or tapped, and the next run skips it', async () => {
    // The real vault resolver throws credentials_unreadable for a field with no row (vault-resolver.ts).
    const noLoginPassword = (c: FakeClock) => {
      const h = host(c);
      const { login_password: _gone, ...rest } = VAULT;
      void _gone;
      const has = fixedSecrets({ [LOGIN_ID]: rest });
      (h as unknown as { cfg: { secrets: SecretResolver } }).cfg.secrets = {
        async resolve(ref, signal) {
          if (ref.field === 'login_password') throw new SecretUnavailableError('credentials_unreadable');
          return has.resolve(ref, signal);
        },
      };
      return h;
    };
    const r = run(growwAdapter, growwLogin(LOGIN_ID, { loginMode: 'auto' }), noLoginPassword, [{ value: OTP }]);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(credentials_unreadable)');
    expect(r.prompter.requests).toEqual([]);
    expect(fills(r.host)).toEqual([GROWW_SEL.email]);
    // NEXT on the email step only: SUBMIT is never tapped with an empty password box.
    expect(clicksOn(r.host, GROWW.landing, GROWW.login)).toEqual([GROWW_SEL.landingLogin, GROWW_SEL.otherEmail, GROWW_SEL.loginButton]);
    expect(r.host.log.some((a) => a.op === 'typeKeys')).toBe(false);
    expect(blocksNextRun('credentials_unreadable')).toBe(true);
    noSecretLeaked(r);
  });
});
