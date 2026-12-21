/**
 * EPFO through the engine, end to end, on hand-written pages in the shape of EPFO's (made-up member
 * IDs and balances, __fixtures__/epfo) and a fake host. No browser and no network: blockNetwork()
 * fails any attempt. EPFO's real pages are checked by epfo-capture.local.test.ts, outside git.
 */
import { epfoAdapter, parseAmount, readMemberBalances } from '../adapters/epfo';
import { adapterRig, fills } from '../testing/adapter-rig';
import { EPFO, epfoHost, epfoLogin, epfoPerson, SEL, type EpfoScenario } from '../testing/epfo-scenario';
import { loadFixtureSet, parsePage } from '../testing/fixture-harness';
import { EPFO_FIXTURES } from '../testing/epfo-scenario';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { fixedSecrets } from '../testing/fake-host';
import { offeredLoginModes, providerById, type ProviderEntry } from '@/lib/providers/registry';

blockNetwork();

const HOLDINGS = [
  { ref: 'mid-1234', kind: 'epf_account', label: 'EPF account', valuePaise: 45231000 },
  { ref: 'mid-5678', kind: 'epf_account', label: 'EPF account', valuePaise: 10500000 },
  { ref: 'mid-9012', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
  { ref: 'mid-3456', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
  { ref: 'mid-7890', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
  { ref: 'mid-2345', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
];

function epfoRig(sc: EpfoScenario = {}, person = true, loginMode: 'user_types' | 'autofill' | 'auto' = 'user_types') {
  const login = epfoLogin('epfo-1', { loginMode });
  const r = adapterRig({ adapter: epfoAdapter, host: (c) => epfoHost(c, sc), logins: [login] });
  if (person) epfoPerson(r.clock, r.host, sc);
  return r;
}

/** Made-up values only. */
const SAVED = fixedSecrets({ 'epfo-1': { username: 'made-up-uan', password: 'made-up-pass' } });

describe('EPFO fill (autofill: the app types the UAN and password, the person does the rest)', () => {
  it('offers typing, filling and fully automatic, and hands over in filling', () => {
    const entry = providerById('epfo') as ProviderEntry;
    expect(offeredLoginModes(entry)).toEqual(['user_types', 'autofill', 'auto']);
    expect(epfoAdapter.handsOverAfterFill).toBe(true);
  });

  it('types the saved UAN and password once on the sign-in page and taps nothing there; the person types the CAPTCHA and OTP', async () => {
    const r = epfoRig({ secrets: SAVED }, true, 'autofill');
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(fills(r.host)).toEqual([SEL.username, SEL.password]);
    expect(r.host.log.filter((a) => a.op === 'click' && (a as { url: string }).url.startsWith(EPFO.login))).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.sink.saves[0].holdings).toEqual(HOLDINGS);
  });

  it('fully automatic is run as filling: the app never taps Sign In', async () => {
    const r = epfoRig({ secrets: SAVED }, true, 'auto');
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.host.clicks()).toEqual([SEL.logout]);
  });
});

describe('EPFO end to end (user_types)', () => {
  it('the person signs in on EPFO\'s page; the app fills nothing, reads every member ID on the home and logs out', async () => {
    const r = epfoRig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([
      { runId: summary.runId, recordDate: '2026-12-05', loginId: 'epfo-1', memberId: 'member-1', provider: 'epfo', target: 'holdings', holdings: HOLDINGS },
    ]);
    expect(fills(r.host)).toEqual([]);
    expect(r.prompter.requests).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.logout]);
    // Nothing was read off a page before the URL said logged in, and the app loaded no URL but the login page.
    const firstSnap = r.host.log.find((a) => a.op === 'snapshot') as { url: string };
    expect(firstSnap.url).toBe(EPFO.home);
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([EPFO.login]);
  });

  it('a sign-in that lands on the passbook page: the app clicks the header\'s Home once, then reads', async () => {
    const r = epfoRig({ landing: 'passbook' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves[0].holdings).toEqual(HOLDINGS);
    expect(r.host.clicks()).toEqual([SEL.homeLink, SEL.logout]);
  });

  it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
    const r = epfoRig({}, false);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(login_timeout)', 'read:holdings=skipped(login_failed)']);
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
    expect(r.host.log.some((a) => a.op === 'snapshot')).toBe(false);
  });

  it('a session still open (the login page goes straight to home): session_open, nothing read', async () => {
    const r = epfoRig({ sessionOpen: true }, false);
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(session_open)');
    expect(r.sink.saves).toEqual([]);
  });

  it.each([
    ['the home whose balances all read 0', 'passbook-home'],
    ['member balances that do not add up to the total', 'home-mismatch.html'],
    ['a total of 0', 'home-zero.html'],
    ['an amount that does not read', 'home-bad-amount.html'],
  ])('refuses the whole read on %s: layout_changed, nothing saved', async (_name, home) => {
    const r = epfoRig({ home });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
  });

  it('a dialog on the home stops the read; nothing on it is clicked and Logout is not tapped under it', async () => {
    const r = epfoRig({ home: 'home-dialog.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
  });

  it('a password prompt over the home is a security prompt: nothing clicked', async () => {
    const r = epfoRig({ home: 'security-prompt.html' });
    const summary = await r.run();
    // The home is the first page after sign-in, so the login step itself stops on it.
    expect(stepCodes(summary)).toEqual(['login=failed(security_prompt)', 'read:holdings=skipped(security_prompt)']);
    expect(r.sink.saves).toEqual([]);
    expect(r.host.clicks()).toEqual([]);
  });

  it('a session EPFO ended (Home lands on /login?error=): session_lost, nothing saved', async () => {
    const r = epfoRig({ landing: 'passbook', session: 'expired' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.sink.saves).toEqual([]);
  });
});

describe('EPFO adapter details', () => {
  const set = loadFixtureSet(EPFO_FIXTURES);
  const page = (file: string) => {
    const f = set.fixtures.find((x) => x.file === file)!;
    return parsePage(f.url, f.html, f.title);
  };

  it('reads amounts in Indian grouping only', () => {
    expect(parseAmount('4,52,310')).toBe(452310);
    expect(parseAmount('12,34,56,789')).toBe(123456789);
    expect(parseAmount('\u20b9 1,05,000')).toBe(105000);
    expect(parseAmount('0')).toBe(0);
    expect(parseAmount('2500.50')).toBe(2500.5);
    for (const bad of ['', '-1,000', '1,0000', ',100', '1,000,', 'NA', '1 000', '4,52,310.0X']) expect(parseAmount(bad)).toBeNaN();
  });

  it('tells logged-in, sign-in and other EPFO URLs apart', () => {
    expect(epfoAdapter.urlState(EPFO.login)).toBe('pre_login');
    expect(epfoAdapter.urlState(EPFO.expired)).toBe('pre_login');
    expect(epfoAdapter.urlState('https://passbook.epfindia.gov.in/MemberPassBook/')).toBe('pre_login');
    for (const u of [EPFO.home, EPFO.passbook, 'https://passbook.epfindia.gov.in/MemberPassBook/service-history?token=X']) {
      expect(epfoAdapter.urlState(u)).toBe('post_login');
    }
    // The plain-HTTP hop EPFO's expired-token redirect makes, another site, and another path are not EPFO's.
    expect(epfoAdapter.urlState('http://passbook.epfindia.gov.in/MemberPassBook/home?token=X')).toBe('unknown');
    expect(epfoAdapter.urlState('https://unifiedportal-mem.epfindia.gov.in/memberinterface/')).toBe('unknown');
    expect(epfoAdapter.urlState('https://passbook.epfindia.gov.in/MemberPassBook/logout')).toBe('unknown');
    expect(epfoAdapter.urlState('not a url')).toBe('unknown');
  });

  it('waits for the total while EPFO is still filling the card', () => {
    const p = page('desktop/home-loading.html');
    const next = epfoAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, p, epfoAdapter.classify(p));
    expect(next).toEqual({ type: 'waitFor', condition: { kind: 'selector', selector: `${SEL.total}:not(:empty)` }, timeoutMs: 15_000, label: 'EPFO balances' });
  });

  it('describes the login form with its CAPTCHA, and the OTP as six one-digit boxes and Verify', () => {
    const p = page('synthetic/passbook-login.html');
    const c = epfoAdapter.classify(p);
    expect(epfoAdapter.loginForm(p, c)).toEqual({ username: SEL.username, password: SEL.password, submit: SEL.loginSubmit, captcha: { input: SEL.captchaInput, image: SEL.captchaImage } });
    expect(epfoAdapter.otpForm(p, c)).toBeNull();
    const otp = page('synthetic/passbook-login-otp.html');
    const form = epfoAdapter.otpForm(otp, epfoAdapter.classify(otp));
    expect(form?.submit).toBe(SEL.otpVerify);
    expect(form?.boxes).toHaveLength(6);
    // Each box selector names exactly its own box, in order.
    const all = Array.from(otp.doc.querySelectorAll(SEL.otpBoxes));
    form?.boxes?.forEach((b, i) => {
      expect(otp.doc.querySelectorAll(b)).toHaveLength(1);
      expect(otp.doc.querySelector(b)).toBe(all[i]);
    });
    expect(form?.input).toBe(form?.boxes?.[0]);
    expect(epfoAdapter.maxLoginMode).toBe('auto');
  });

  it('logs out from a logged-in page only, and never under a dialog', () => {
    const at = (file: string) => {
      const p = page(file);
      return epfoAdapter.logout!(p, epfoAdapter.classify(p));
    };
    expect(at('desktop/home.html')).toEqual({ type: 'click', selector: SEL.logout, label: 'Logout' });
    expect(at('synthetic/passbook-view-member1.html')).toEqual({ type: 'click', selector: SEL.logout, label: 'Logout' });
    expect(at('desktop/home-dialog.html')).toBeNull();
    expect(at('synthetic/passbook-login.html')).toBeNull();
  });

  it('reads the structure of the home whose balances read 0: six member rows, each with one ID and one balance', () => {
    // Every balance on this page reads 0, so it is refused; a test-local copy with other member IDs
    // and one balance shows the selectors find every row.
    const zero = page('synthetic/passbook-home.html');
    expect(readMemberBalances(zero.doc)).toBeNull();
    let n = 0;
    const html = (set.fixtures.find((x) => x.file === 'synthetic/passbook-home.html')!.html)
      .replace(/(<span name="mid-mid"[^>]*>\s*)[A-Z]{5}[0-9]{17}/g, (_m, head: string) => `${head}ZZABC${String(++n).padStart(17, '0')}`)
      .replace(/(<span id="bal-1"[^>]*>)[^<]*/, '$11,00,000')
      .replace(/(id="bal-total2">)[^<]*/, '$11,00,000');
    expect(readMemberBalances(parsePage(EPFO.home, html).doc)).toEqual([
      { digits: '00000000000000001', rupees: 100000 },
      ...[2, 3, 4, 5, 6].map((i) => ({ digits: String(i).padStart(17, '0'), rupees: 0 })),
    ]);
  });

  it('blocks every action while a dialog shows, and only then', () => {
    const shows = (html: string) => {
      const doc = parsePage(EPFO.home, html).doc;
      return epfoAdapter.blockers.some((b) => doc.querySelector(b) !== null);
    };
    expect(shows(set.fixtures.find((x) => x.file === 'desktop/home-dialog.html')!.html)).toBe(true);
    expect(shows(set.fixtures.find((x) => x.file === 'desktop/home.html')!.html)).toBe(false);
    // The passbook page's hidden Bootstrap modals (aria-hidden) do not block.
    expect(shows(set.fixtures.find((x) => x.file === 'synthetic/passbook-view-member1.html')!.html)).toBe(false);
  });
});
