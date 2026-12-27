/**
 * "Fill my login, I tap Login" for the providers whose login the app hands over after the fill
 * (ProviderAdapter.handsOverAfterFill): each one's hand-written sign-in page (made-up, in its
 * __fixtures__ folder) and a fake host. The app types the saved fields once, taps nothing on the
 * sign-in page, asks nothing in the app, and the person finishes the login on the page. No browser
 * and no network. EPFO's own cases are in epfo-engine.test.ts, the engine's in
 * engine-login-handover.test.ts.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ProviderAdapter } from '../adapter';
import type { FakeClock } from '../clock';
import type { SecretResolver } from '../secrets';
import type { LoginMode, LoginTarget } from '../types';
import { adapterRig, fills } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets, type FakePage } from '../testing/fake-host';
import { parsePage } from '../testing/fixture-harness';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { offeredLoginModes, providerById, type ProviderEntry } from '@/lib/providers/registry';
import { proteanAdapter } from '../adapters/protean';
import { iciciAdapter } from '../adapters/icici';
import { ICICI, ICICI_FIXTURES, iciciHost, iciciLogin, iciciPerson, SEL as ICICI_SEL } from '../testing/icici-scenario';
import { sbiAdapter } from '../adapters/sbi';
import { SBI, SBI_FIXTURES, sbiHost, sbiLogin, sbiPerson, SEL as SBI_SEL } from '../testing/sbi-scenario';
import { canaraAdapter } from '../adapters/canara';
import { CANARA, CANARA_FIXTURES, canaraHost, canaraLogin, canaraPerson, SEL as CANARA_SEL } from '../testing/canara-scenario';
import { zerodhaAdapter } from '../adapters/zerodha';
import { KITE, ZERODHA_FIXTURES, zerodhaHost, zerodhaLogin, zerodhaPerson, SEL as ZERODHA_SEL } from '../testing/zerodha-scenario';
import { mfcentralAdapter } from '../adapters/mfcentral';
import { MFC, MFCENTRAL_FIXTURES, mfcentralHost, mfcentralLogin, mfcentralPerson, SEL as MFC_SEL } from '../testing/mfcentral-scenario';
import { tataAiaAdapter, TATA_AIA_SEL } from '../adapters/tata-aia';
import { PROTEAN, PROTEAN_FIXTURES, proteanHost, proteanLogin, proteanPerson, SEL as PROTEAN_SEL } from '../testing/protean-scenario';

blockNetwork();

/** Tata AIA's sign-in page and dashboard (made-up, __fixtures__/tata-aia), for its case below. */
const TATA_FIXTURES = path.join(__dirname, '../__fixtures__/tata-aia');
const TATA = { login: 'https://myinsurance.tataaia.com/portfolio/login', dashboard: 'https://myinsurance.tataaia.com/portfolio/policy/dashboard' };
const tataPage = (file: string): FakePage => ({ html: fs.readFileSync(path.join(TATA_FIXTURES, 'mobile', file), 'utf8'), title: 'Tata AIA Life Insurance' });
const tataHost = (clock: FakeClock, secrets: SecretResolver) =>
  new FakeHost({ pages: { [TATA.login]: tataPage('login.html'), [TATA.dashboard]: tataPage('dashboard.html') }, clicks: {}, redirects: {}, secrets, clock });
/** The person types the date of birth, taps Login With OTP and types the OTP: they are on the dashboard. */
const tataPerson = (clock: FakeClock, host: FakeHost) =>
  void clock.sleep(20_000).then(() => {
    if (host.currentUrl === TATA.login) host.userNavigate(TATA.dashboard);
  });

interface Case {
  provider: string;
  adapter: ProviderAdapter;
  host: (clock: FakeClock, secrets: SecretResolver) => FakeHost;
  person: (clock: FakeClock, host: FakeHost) => void;
  login: (mode: LoginMode) => LoginTarget;
  loginUrl: string;
  /** The sign-in page as a file, to check the form on its own. */
  loginFile: string;
  /** What the app types, in order: the selectors of the vault's fields. */
  fills: string[];
  codes: string[];
}

const CASES: Case[] = [
  {
    provider: 'protean_cra',
    adapter: proteanAdapter,
    host: (clock, secrets) => proteanHost(clock, { secrets }),
    person: proteanPerson,
    login: (loginMode) => proteanLogin('protean-1', { loginMode }),
    loginUrl: PROTEAN.login,
    loginFile: path.join(PROTEAN_FIXTURES, 'desktop/login.html'),
    fills: [PROTEAN_SEL.username, PROTEAN_SEL.password],
    codes: ['login=done', 'read:holdings=done'],
  },
  {
    provider: 'icici',
    adapter: iciciAdapter,
    host: (clock, secrets) => iciciHost(clock, { secrets }),
    person: iciciPerson,
    login: (loginMode) => iciciLogin('icici-1', { loginMode }),
    loginUrl: ICICI.login,
    loginFile: path.join(ICICI_FIXTURES, 'synthetic/login.html'),
    fills: [ICICI_SEL.username, ICICI_SEL.password],
    codes: ['login=done', 'read:balances=done', 'read:deposits=done'],
  },
  {
    provider: 'sbi',
    adapter: sbiAdapter,
    host: (clock, secrets) => sbiHost(clock, { secrets }),
    person: (clock, host) => sbiPerson(clock, host),
    login: (loginMode) => sbiLogin('sbi-1', { loginMode }),
    loginUrl: SBI.login,
    loginFile: path.join(SBI_FIXTURES, 'synthetic/login.html'),
    fills: [SBI_SEL.username, SBI_SEL.password],
    codes: ['login=done', 'read:balances=done', 'read:deposits=done'],
  },
  {
    provider: 'canara',
    adapter: canaraAdapter,
    host: (clock, secrets) => canaraHost(clock, { secrets }),
    person: canaraPerson,
    login: (loginMode) => canaraLogin('canara-1', { loginMode }),
    loginUrl: CANARA.login,
    loginFile: path.join(CANARA_FIXTURES, 'mobile/login.html'),
    fills: [CANARA_SEL.username, CANARA_SEL.password],
    codes: ['login=done', 'read:balances=done', 'read:deposits=done'],
  },
  {
    provider: 'zerodha',
    adapter: zerodhaAdapter,
    host: (clock, secrets) => zerodhaHost(clock, { secrets }),
    person: (clock, host) => zerodhaPerson(clock, host),
    login: (loginMode) => zerodhaLogin('zerodha-1', { loginMode }),
    loginUrl: KITE.login,
    loginFile: path.join(ZERODHA_FIXTURES, 'mobile/login.html'),
    fills: [ZERODHA_SEL.username, ZERODHA_SEL.password],
    codes: ['login=done', 'read:holdings=done'],
  },
  {
    provider: 'mf_central',
    adapter: mfcentralAdapter,
    host: (clock, secrets) => mfcentralHost(clock, { secrets }),
    person: mfcentralPerson,
    login: (loginMode) => mfcentralLogin('mfc-1', { loginMode }),
    loginUrl: MFC.signin,
    loginFile: path.join(MFCENTRAL_FIXTURES, 'mobile/signin.html'),
    fills: [MFC_SEL.userId, MFC_SEL.password],
    codes: ['login=done', 'read:holdings=done'],
  },
  {
    // The vault holds the mobile number, email or policy number and the date of birth.
    provider: 'tata_aia',
    adapter: tataAiaAdapter,
    host: tataHost,
    person: tataPerson,
    login: (loginMode) => ({ id: 'tata-1', provider: 'tata_aia', label: 'Tata AIA Life', loginMode, memberId: 'member-1' }),
    loginUrl: TATA.login,
    loginFile: path.join(TATA_FIXTURES, 'mobile/login.html'),
    fills: [TATA_AIA_SEL.username, TATA_AIA_SEL.dateOfBirth],
    codes: ['login=done', 'read:holdings=done'],
  },
];

/** Made-up values only. */
function saved(c: Case): SecretResolver {
  return fixedSecrets({ [c.login('user_types').id]: { username: 'made-up-user', password: 'made-up-pass', login_password: 'made-up-login-pass', date_of_birth: '01/01/2000' } });
}

function rig(c: Case, mode: LoginMode, person = true) {
  const r = adapterRig({ adapter: c.adapter, host: (clock) => c.host(clock, saved(c)), logins: [c.login(mode)] });
  if (person) c.person(r.clock, r.host);
  return r;
}

const clicksOn = (h: FakeHost, url: string) => h.log.filter((a) => a.op === 'click' && (a as { url: string }).url === url);

describe.each(CASES)('$provider: fill, then the person finishes on the page', (c) => {
  it('offers typing and filling, and fully automatic where the app does every step (pf-full-auto-all)', () => {
    const entry = providerById(c.provider) as ProviderEntry;
    // MF Central stays at filling: its reCAPTCHA tick and security answer are not ones the app can do.
    // ICICI runs fully automatic, its picture puzzle left to the person (pf-icici-full-auto).
    const capped = c.provider === 'mf_central';
    expect(offeredLoginModes(entry)).toEqual(capped ? ['user_types', 'autofill'] : ['user_types', 'autofill', 'auto']);
    expect(c.adapter.maxLoginMode).toBe(entry.maxLoginMode);
    expect(c.adapter.handsOverAfterFill).toBe(true);
  });

  it('its sign-in page names one field for each saved field, and nothing the vault does not hold', () => {
    const entry = providerById(c.provider) as ProviderEntry;
    const page = parsePage(c.loginUrl, fs.readFileSync(c.loginFile, 'utf8'));
    const cls = c.adapter.classify(page);
    expect(cls.view).toBe('login');
    const form = c.adapter.loginForm(page, cls);
    expect(form).not.toBeNull();
    const keys = { username: 'username', loginPassword: 'login_password', dateOfBirth: 'date_of_birth', password: 'password' } as const;
    const named = (Object.keys(keys) as (keyof typeof keys)[]).filter((k) => typeof form?.[k] === 'string');
    expect(named.map((k) => keys[k])).toEqual(entry.secretFields.map((f) => f.field));
    for (const k of named) expect(page.doc.querySelectorAll(form?.[k] as string)).toHaveLength(1);
    // The saved password goes only into a password box (the engine refuses any other).
    if (form?.password) expect((page.doc.querySelector(form.password) as HTMLInputElement).type).toBe('password');
  });

  it('types the saved login once on the sign-in page, taps nothing there and asks nothing in the app', async () => {
    const r = rig(c, 'autofill');
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(c.codes);
    expect(fills(r.host)).toEqual(c.fills);
    expect(clicksOn(r.host, c.loginUrl)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.sink.saves.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.host.log)).not.toContain('made-up-pass');
  });

  it('typing types nothing; where fully automatic is not offered, a saved auto runs as filling', async () => {
    const typed = rig(c, 'user_types');
    expect(stepCodes(await typed.run())).toEqual(c.codes);
    expect(fills(typed.host)).toEqual([]);
    if (c.adapter.maxLoginMode === 'auto') return; // Driven by the app: login-auto-providers.test.ts.
    const auto = rig(c, 'auto');
    expect(stepCodes(await auto.run())).toEqual(c.codes);
    expect(auto.events.find((e) => e.type === 'login_mode')).toMatchObject({ requested: 'auto', used: 'autofill' });
    expect(clicksOn(auto.host, c.loginUrl)).toEqual([]);
  });

  it('the person never finishes: the login typed once, and login_unconfirmed, since the person may have tapped Login (a date of birth counts as a credential)', async () => {
    const r = rig(c, 'autofill', false);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_unconfirmed)');
    expect(summary.blockedLogins).toHaveLength(1);
    expect(fills(r.host)).toEqual(c.fills);
  });
});

describe('MF Central: filled only on its sign-in route', () => {
  it('another signed-out /investor step with the same fields gets no form, so nothing is typed there', () => {
    const html = fs.readFileSync(path.join(MFCENTRAL_FIXTURES, 'mobile/signin.html'), 'utf8');
    const onSignin = parsePage(MFC.signin, html);
    expect(mfcentralAdapter.loginForm(onSignin, mfcentralAdapter.classify(onSignin))).not.toBeNull();
    const elsewhere = parsePage(MFC.signin.replace('/investor/signin', '/investor/reset'), html);
    const cls = mfcentralAdapter.classify(elsewhere);
    expect(cls.view).toBe('login');
    expect(mfcentralAdapter.loginForm(elsewhere, cls)).toBeNull();
  });
});

describe('MF Central: its sign-in intro comes first', () => {
  it('waits on the intro past three polls until the person taps its Login, then fills the form', async () => {
    const c = CASES.find((x) => x.provider === 'mf_central') as (typeof CASES)[number];
    const r = adapterRig({
      adapter: c.adapter,
      host: (clock) => {
        const h = c.host(clock, saved(c));
        const pages = (h as unknown as { cfg: { pages: Record<string, { html: string; title: string }> } }).cfg.pages;
        pages['mfc:signin-form'] = pages[MFC.signin];
        pages[MFC.signin] = { html: fs.readFileSync(path.join(MFCENTRAL_FIXTURES, 'mobile/signin-intro.html'), 'utf8'), title: 'MFCentral' };
        return h;
      },
      logins: [c.login('autofill')],
    });
    // Ten seconds on the intro, then the person taps Login and the site draws the form in place.
    void r.clock.sleep(10_000).then(() => {
      r.host.pageMorph('mfc:signin-form');
      c.person(r.clock, r.host);
    });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(c.codes);
    expect(fills(r.host)).toEqual(c.fills);
  });
});
