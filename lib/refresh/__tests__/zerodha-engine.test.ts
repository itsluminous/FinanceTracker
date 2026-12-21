/**
 * Zerodha Kite through the engine, end to end, on hand-written pages and a fake host at phone width.
 * No browser and no network: blockNetwork() fails any attempt. Made-up values only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { zerodhaAdapter, ZERODHA_BLOCKERS } from '../adapters/zerodha';
import { adapterRig, fills } from '../testing/adapter-rig';
import { KITE, SEL, ZERODHA_FIXTURES, zerodhaHost, zerodhaLogin, zerodhaPerson, type ZerodhaScenario } from '../testing/zerodha-scenario';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { parsePage } from '../testing/fixture-harness';
import { isRendered } from '../dom';

blockNetwork();

const expected = JSON.parse(fs.readFileSync(path.join(ZERODHA_FIXTURES, 'expected.json'), 'utf8')) as { fixtures: { file: string; holdings?: { holdings: unknown[] } }[] };
const HOLDINGS = expected.fixtures.find((f) => f.file === 'mobile/holdings-all.html')!.holdings!.holdings;
const fixture = (f: string) => fs.readFileSync(path.join(ZERODHA_FIXTURES, f), 'utf8');

/** Controls the reader must never tap: a holding's symbol (the sell window), rows, sort, search, Basket, Download, the notice's button. */
const NEVER = ['a.initial', 'tbody tr', 'su-table-sort-handle', 'search', 'basket', 'download', 'risk-disclosure', 'orders', 'funds', 'positions'];

function rig(sc: ZerodhaScenario = {}, closeMs: number | null = 5_000) {
  const r = adapterRig({ adapter: zerodhaAdapter, host: (c) => zerodhaHost(c, sc), logins: [zerodhaLogin()] });
  zerodhaPerson(r.clock, r.host, 20_000, closeMs);
  return r;
}

describe('Zerodha end to end (user_types, phone width)', () => {
  it('the person signs in and closes the notice; the app opens the menu, Holdings, the All tab, reads every holding and logs out', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([{ runId: summary.runId, recordDate: '2026-12-05', loginId: 'zerodha-1', memberId: 'member-1', provider: 'zerodha', target: 'holdings', holdings: HOLDINGS }]);
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.menuButton, SEL.menuHoldings, SEL.allTab, SEL.menuButton, SEL.menuLogout]);
    for (const c of r.host.clicks()) for (const n of NEVER) expect(c.includes(n)).toBe(false);
    // The app loaded no URL but the login page: every other page came from a tap.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([KITE.login]);
    expect(r.host.currentUrl).toBe(KITE.loggedOut);
  });

  it('the person never closes the notice: the login times out, nothing is tapped or read', async () => {
    const r = rig({}, null);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=failed(login_timeout)', 'read:holdings=skipped(login_failed)']);
    expect(r.host.clicks()).toEqual([]);
    expect(r.sink.saves).toEqual([]);
  });

  const refused = ['value-off', 'total-off', 'count-off', 'silver-etf', 'debenture', 'bad-isin', 'tag', 'masked', 'columns', 'other-tab-rows'];
  for (const name of refused) {
    it(`holdings-all-${name}: the whole read is refused, nothing is saved, and the app still logs out`, async () => {
      const r = rig({ all: `holdings-all-${name}.html` });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      expect(r.host.clicks().slice(-2)).toEqual([SEL.menuButton, SEL.menuLogout]);
    });
  }

  for (const name of ['order-window', 'dialog']) {
    it(`holdings-all-${name}: a shown ${name === 'dialog' ? 'dialog' : 'order window'} stops the read, and nothing is tapped under it`, async () => {
      const r = rig({ all: `holdings-all-${name}.html` });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      expect(r.host.clicks()).toEqual([SEL.menuButton, SEL.menuHoldings, SEL.allTab]);
    });
  }

  it('a session Kite ended (Holdings lands on the sign-in page): session_lost, nothing saved', async () => {
    const r = rig({ sessionLost: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.sink.saves).toEqual([]);
  });
});

describe('Zerodha pages', () => {
  it('tells logged-in, sign-in and other URLs apart', () => {
    const s = (u: string) => zerodhaAdapter.urlState(u);
    expect(s('https://kite.zerodha.com/')).toBe('pre_login');
    expect(s('https://kite.zerodha.com/#loggedout')).toBe('pre_login');
    expect(s('https://kite.zerodha.com/?next=X')).toBe('pre_login');
    for (const p of ['dashboard', 'dashboard/', 'holdings', 'holdings/all', 'holdings/equity', 'holdings/mutualfund', 'marketwatch', 'orders']) expect(s(`https://kite.zerodha.com/${p}`)).toBe('post_login');
    expect(s('https://kite.zerodha.com/logout')).toBe('unknown');
    expect(s('https://kite.zerodha.com/connect/login')).toBe('unknown');
    expect(s('https://console.zerodha.com/portfolio/holdings')).toBe('unknown');
    expect(s('http://kite.zerodha.com/dashboard')).toBe('unknown');
  });

  it('the notice after login waits for the person, and stops a read', () => {
    const p = parsePage(KITE.dashboard, fixture('mobile/dashboard-disclosure.html'));
    const c = zerodhaAdapter.classify(p);
    expect(zerodhaAdapter.next({ kind: 'login' }, p, c)).toEqual({ type: 'needs_user', kind: 'login' });
    expect(zerodhaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, p, c)).toEqual({ type: 'blocked', reason: 'unknown_page' });
    expect(zerodhaAdapter.logout!(p, c)).toBeNull();
    // The host would refuse any tap while it shows.
    expect(ZERODHA_BLOCKERS.some((b) => Array.from(p.doc.querySelectorAll(b)).some(isRendered))).toBe(true);
  });

  it('blocks nothing on a quiet page, and blocks a shown order window', () => {
    const quiet = parsePage(KITE.all, fixture('mobile/holdings-all.html')).doc;
    expect(ZERODHA_BLOCKERS.flatMap((b) => Array.from(quiet.querySelectorAll(b))).filter(isRendered)).toEqual([]);
    const order = parsePage(KITE.all, fixture('mobile/holdings-all-order-window.html')).doc;
    expect(ZERODHA_BLOCKERS.flatMap((b) => Array.from(order.querySelectorAll(b))).filter(isRendered).length).toBeGreaterThan(0);
  });

  it('on a desktop uses the top menu, and on another tab opens All', () => {
    const d = parsePage(KITE.dashboard, fixture('desktop/dashboard.html'));
    expect(zerodhaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, d, zerodhaAdapter.classify(d))).toMatchObject({ type: 'click', selector: SEL.topHoldings });
    const mf = parsePage(`${'https://kite.zerodha.com'}/holdings/mutualfund`, fixture('desktop/holdings-mutualfund.html'));
    expect(zerodhaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, mf, zerodhaAdapter.classify(mf))).toMatchObject({ type: 'click', selector: SEL.allTab });
  });

  it('waits for the rows when the All tab has drawn none yet', () => {
    const p = parsePage(KITE.all, fixture('mobile/holdings-all-loading.html'));
    expect(zerodhaAdapter.next({ kind: 'read', target: { kind: 'holdings' } }, p, zerodhaAdapter.classify(p))).toMatchObject({ type: 'waitFor', timeoutMs: 10_000 });
  });

  it('describes the login form (never filled in user_types), the 2FA field only on its step, and no address of its own', () => {
    const p = parsePage(KITE.login, fixture('mobile/login.html'));
    const c = zerodhaAdapter.classify(p);
    expect(zerodhaAdapter.loginForm(p, c)).toEqual({ username: SEL.username, password: SEL.password, submit: SEL.loginSubmit });
    expect(zerodhaAdapter.otpForm(p, c)).toBeNull();
    const twofa = parsePage(KITE.login, fixture('mobile/twofa.html'));
    const t = zerodhaAdapter.classify(twofa);
    expect(zerodhaAdapter.loginForm(twofa, t)).toBeNull();
    expect(zerodhaAdapter.otpForm(twofa, t)).toEqual({ input: SEL.twofaInput, submit: SEL.twofaSubmit });
    // The 2FA step is a code the app asks for only while logging in.
    expect(zerodhaAdapter.next({ kind: 'login', mode: 'auto' }, twofa, t)).toEqual({ type: 'needs_user', kind: 'otp' });
    expect(zerodhaAdapter.recoverUrl('mobile')).toBeNull();
    expect(zerodhaAdapter.maxLoginMode).toBe('auto');
  });
});
