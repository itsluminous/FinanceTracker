/**
 * MF Central through the engine, end to end, on hand-written pages and a fake host at phone width.
 * No browser and no network: blockNetwork() fails any attempt. Made-up values only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { mfcentralAdapter } from '../adapters/mfcentral';
import { adapterRig, fills } from '../testing/adapter-rig';
import { FUND_TAB, MFC, MFCENTRAL_FIXTURES, SEL, card, mfcentralHost, mfcentralLogin, mfcentralPerson, type MfcScenario } from '../testing/mfcentral-scenario';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';

blockNetwork();

const expected = JSON.parse(fs.readFileSync(path.join(MFCENTRAL_FIXTURES, 'expected.json'), 'utf8')) as { fixtures: { file: string; holdings?: { holdings: unknown[] } }[] };
const held = (f: string) => expected.fixtures.find((x) => x.file === `mobile/${f}.html`)!.holdings!.holdings;
const ALL = [...held('group-soa-alpha'), ...held('group-soa-beta'), ...held('group-soa-gamma'), ...held('group-demat-alpha')];

/** The only controls the reader may tap: the menu, Portfolio, the list tabs, the cards, the back arrow, the profile menu and Logout. */
const ALLOWED = new Set([SEL.menuButton, SEL.navPortfolio, SEL.soaTab, SEL.dematTab, FUND_TAB, card(1), card(2), card(3), SEL.back, SEL.profile, SEL.logout]);
/** Controls that buy, sell, switch or change anything: never one of these. */
const NEVER = ['invest', 'Invest', 'dots', 'Transact', 'Service', 'SEBI', 'Track', 'sortby', 'folio-dropdown', 'holding-type', 'search', 'more-dropdown', 'notifications', 'customBtn', 'menuitem"]:nth-of-type(1)'];
const tapsOnly = (clicks: string[]) => {
  for (const c of clicks) {
    expect(ALLOWED.has(c)).toBe(true);
    for (const n of NEVER) expect(c.includes(n)).toBe(false);
  }
};

function rig(sc: MfcScenario = {}) {
  const r = adapterRig({ adapter: mfcentralAdapter, host: (c) => mfcentralHost(c, sc), logins: [mfcentralLogin()] });
  mfcentralPerson(r.clock, r.host);
  return r;
}

/** One fund house: back to the portfolio (it opens on SoA and Asset Allocation), the Fund House tab, then its card. */
const soaVisit = (n: number) => [SEL.back, FUND_TAB, card(n)];

describe('MF Central end to end (user_types, phone width)', () => {
  it('the person signs in; the app opens every fund house of both lists, saves them as one read, and logs out', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([{ runId: summary.runId, recordDate: '2026-12-05', loginId: 'mfc-1', memberId: 'member-1', provider: 'mf_central', target: 'holdings', holdings: ALL }]);
    expect(fills(r.host)).toEqual([]);
    expect(r.host.clicks()).toEqual([
      SEL.menuButton,
      SEL.navPortfolio,
      FUND_TAB,
      card(1),
      ...soaVisit(2),
      ...soaVisit(3),
      // The Demat list: back, its tab (the Fund House tab is its only one), its one card.
      SEL.back,
      SEL.dematTab,
      card(1),
      SEL.profile,
      SEL.logout,
    ]);
    tapsOnly(r.host.clicks());
    // The app loaded no URL but the sign-in page: every other page came from a tap.
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([MFC.signin]);
    expect(r.host.currentUrl).toBe(MFC.signin);
  });

  it('saves every scheme with its units and NAV, and leaves out the one whose value is 0', () => {
    expect(ALL).toHaveLength(5);
    for (const h of ALL as { units?: number; priceMicros?: number; valuePaise: number }[]) {
      expect(h.units).toBeGreaterThan(0);
      expect(h.priceMicros).toBeGreaterThan(0);
      expect(h.valuePaise).toBeGreaterThan(0);
    }
  });

  const groupsRefused: [string, MfcScenario][] = [
    ['a value that is not units times NAV', { groups: { alpha: 'group-soa-alpha-value-off.html' } }],
    ['a hybrid fund', { groups: { beta: 'group-soa-beta-hybrid.html' } }],
    ['schemes that do not add up to the fund house total', { groups: { alpha: 'group-soa-alpha-total-off.html' } }],
    ['a folio list in place of one folio', { groups: { alpha: 'group-soa-alpha-folio-list.html' } }],
    ['a scheme with no NAV date', { groups: { alpha: 'group-soa-alpha-no-date.html' } }],
    ['a scheme menu open', { groups: { alpha: 'group-soa-alpha-menu.html' } }],
    ['a scheme at 0 that still holds units', { groups: { alpha: 'group-soa-alpha-zero-held.html' } }],
    ['a scheme card drawn other than captured', { groups: { alpha: 'group-soa-alpha-bad-card.html' } }],
    ['an emptied fund house whose card still shows a value', { groups: { gamma: 'group-soa-gamma-emptied.html' } }],
    ['a Demat page with Invest More', { groups: { dematAlpha: 'group-demat-as-soa.html' } }],
    ['a list whose cards do not add up to its total', { soa: 'portfolio-soa-total-off.html' }],
    ['a list whose count is off', { soa: 'portfolio-soa-count-off.html' }],
    ['a card that does not match its fund house page', { soa: 'portfolio-soa-card-off.html' }],
    ['the Zero Holdings filter set', { soa: 'portfolio-soa-zero-filter.html' }],
    ['an empty Demat list', { demat: 'portfolio-demat-empty.html' }],
  ];
  for (const [why, sc] of groupsRefused) {
    it(`refuses the whole read on ${why}: nothing is saved, not even the other list`, async () => {
      const r = rig(sc);
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      tapsOnly(r.host.clicks());
    });
  }

  it('a fund house whose every scheme was emptied, shown at 0, is opened once and adds nothing', async () => {
    const r = rig({ soa: 'portfolio-soa-gamma-emptied.html', groups: { gamma: 'group-soa-gamma-emptied.html' } });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toHaveLength(1);
    expect(r.sink.saves[0].holdings).toEqual([...held('group-soa-alpha'), ...held('group-soa-beta'), ...held('group-demat-alpha')]);
    expect(r.host.clicks().filter((c) => c === card(3))).toHaveLength(1);
    tapsOnly(r.host.clicks());
  });

  it('a card that opens another fund house\'s page is opened at most twice, then the read is refused', async () => {
    const r = rig({ groups: { alpha: 'group-soa-beta.html' } });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
    expect(r.host.clicks().filter((c) => c === card(1))).toHaveLength(2);
    expect(r.host.clicks().filter((c) => c === SEL.back)).toHaveLength(2);
    tapsOnly(r.host.clicks());
  });

  it.each(['bad-card', 'no-heading', 'empty-heading', 'two-headings'])('an unreadable page of the wanted fund house (%s) is refused where it stands: one open, no back and forth', async (f) => {
    const r = rig({ groups: { alpha: `group-soa-alpha-${f}.html` } });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    const clicks = r.host.clicks();
    expect(clicks.slice(0, 4)).toEqual([SEL.menuButton, SEL.navPortfolio, FUND_TAB, card(1)]);
    expect(clicks.filter((c) => c === card(1))).toHaveLength(1);
    expect(clicks.filter((c) => c === SEL.back)).toHaveLength(0);
    expect(r.sink.saves).toEqual([]);
  });

  it('a session that ends between fund houses fails the read and saves nothing', async () => {
    const r = rig({ sessionLostAfter: 'beta' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.sink.saves).toEqual([]);
  });

  it('a notice still up on the dashboard is the person\'s to close while signing in: the login waits', async () => {
    const r = rig({ dashboard: 'dashboard-notice.html' });
    const summary = await r.run();
    expect(stepCodes(summary)[0]).toBe('login=failed(login_timeout)');
    expect(r.sink.saves).toEqual([]);
    // The notice's OK was never tapped.
    expect(r.host.clicks()).toEqual([]);
  });
});
