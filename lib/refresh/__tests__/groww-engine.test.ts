/**
 * Groww through the engine, end to end, on hand-written pages and a fake host at phone width.
 * No browser and no network: blockNetwork() fails any attempt. Made-up values only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { growwAdapter } from '../adapters/groww';
import { adapterRig, fills } from '../testing/adapter-rig';
import { GROWW, GROWW_FIXTURES, SEL, growwHost, growwLogin, growwPerson, type GrowwScenario } from '../testing/groww-scenario';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';

blockNetwork();

const expected = JSON.parse(fs.readFileSync(path.join(GROWW_FIXTURES, 'expected.json'), 'utf8')) as { fixtures: { file: string; holdings?: { holdings: unknown[] } }[] };
const held = (f: string) => expected.fixtures.find((x) => x.file === f)!.holdings!.holdings;
const BOTH = [...held('mobile/stocks.html'), ...held('mobile/funds.html')];

/**
 * Controls the reader must never tap: a row (a fund's row opens Redeem and Invest more), the Sort
 * header and list, SIPs, the avatar, orders, a sheet. The column switches it may tap are exact.
 */
const NEVER = ['tbody', 'tr', 'sci11', 'schemeCell', 'th:nth-of-type(1)', 'sbp872', 'sip', 'smh36', 'orders', 'rodal', 'button'];
const SWITCHES = [SEL.stockSwitch, SEL.fundSwitch];
const tapsOnly = (clicks: string[]) => {
  for (const c of clicks) if (!SWITCHES.includes(c as (typeof SWITCHES)[number])) for (const n of NEVER) expect(c.includes(n)).toBe(false);
};

function rig(sc: GrowwScenario = {}) {
  const r = adapterRig({ adapter: growwAdapter, host: (c) => growwHost(c, sc), logins: [growwLogin()] });
  growwPerson(r.clock, r.host);
  return r;
}

describe('Groww end to end (user_types, phone width)', () => {
  it('the person signs in; the app opens Dashboard, then Mutual Funds and its column, saves both lists as one read, and taps nothing else', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([{ runId: summary.runId, recordDate: '2026-12-05', loginId: 'groww-1', memberId: 'member-1', provider: 'groww', target: 'holdings', holdings: BOTH }]);
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.dashboardTab, SEL.barFunds, SEL.fundSwitch]);
    tapsOnly(r.host.clicks());
    // The app loaded no URL but the landing page: every other page came from a tap.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([GROWW.landing]);
    // No logout: Groww's phone site has none once signed in.
    expect(r.host.currentUrl).toBe(GROWW.funds);
  });

  it('a stocks list that opens on another column: the app taps its switch once, then reads', async () => {
    const r = rig({ stocksFirst: 'stocks-market-price.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves.map((s) => s.holdings)).toEqual([BOTH]);
    expect(r.host.clicks()).toEqual([SEL.dashboardTab, SEL.stockSwitch, SEL.barFunds, SEL.fundSwitch]);
  });

  const stocksRefused = ['count-off', 'total-off', 'reit', 'pill', 'same-name', 'loading'];
  for (const name of stocksRefused) {
    it(`stocks-${name}: the whole read is refused and nothing is saved, not even the funds`, async () => {
      const r = rig({ stocks: `stocks-${name}.html` });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
    });
  }

  const fundsRefused = ['hybrid', 'total-off', 'pill', 'stale', 'sheet'];
  for (const name of fundsRefused) {
    it(`funds-${name}: the whole read is refused and nothing is saved, not even the stocks`, async () => {
      const r = rig({ funds: `funds-${name}.html` });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      // No row, sheet or Sort control is ever tapped.
      tapsOnly(r.host.clicks());
    });
  }

  it('a list that opens with the funds sheet up stops before any tap on it', async () => {
    const r = rig({ fundsFirst: 'funds-sheet.html' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
    expect(r.host.clicks()).toEqual([SEL.dashboardTab, SEL.barFunds]);
  });

  it('a session Groww ended (Mutual Funds lands on the sign-in page): session_lost, nothing saved', async () => {
    const r = rig({ sessionLost: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.sink.saves).toEqual([]);
  });
});

// Emulator run of 2026-12-26 21:43: Groww's funds column switch steps through its columns, one per
// tap (Day Change, then XIRR, then Current: read live with the watcher). Only its label changes, so
// the app took the first tap for one that did nothing, waited 30 s, and stopped.
describe('Groww: a column switch that steps one column per tap', () => {
  it('Day Change, a tap to XIRR, a tap to Current: two taps at once, then the read', async () => {
    const r = adapterRig({
      adapter: growwAdapter,
      host: (c) => {
        const h = growwHost(c);
        const cfg = (h as unknown as { cfg: { pages: Record<string, { html: string; title: string }>; clicks: Record<string, Record<string, unknown>> } }).cfg;
        const dayChange = cfg.pages[GROWW.funds].html;
        cfg.pages['groww:funds-xirr'] = { html: dayChange.replace('Day Change (%)', 'XIRR (%)'), title: 'Groww' };
        let taps = 0;
        cfg.clicks[GROWW.funds][SEL.fundSwitch] = { decide: () => ({ morph: ++taps === 1 ? 'groww:funds-xirr' : 'groww:funds-current' }) };
        return h;
      },
      logins: [growwLogin()],
    });
    growwPerson(r.clock, r.host);
    const start = r.clock.now();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.host.clicks()).toEqual([SEL.dashboardTab, SEL.barFunds, SEL.fundSwitch, SEL.fundSwitch]);
    // The person's sign-in takes 20 s in the stand-in; the two taps come with no 30 s wait between them.
    expect(r.clock.now() - start).toBeLessThan(35_000);
  });
});
