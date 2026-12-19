/**
 * Tata AIA Life through the engine, end to end, on hand-written pages and a fake host at phone
 * width. No browser and no network: blockNetwork() fails any attempt. Made-up values only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { tataAiaAdapter, TATA_AIA_SEL as SEL } from '../adapters/tata-aia';
import type { FakeClock } from '../clock';
import { adapterRig, fills } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets, type FakePage } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import type { LoginTarget } from '../types';

blockNetwork();

const FIXTURES = path.join(__dirname, '../__fixtures__/tata-aia');
const O = 'https://myinsurance.tataaia.com';
const URL_ = { login: `${O}/portfolio/login`, dashboard: `${O}/portfolio/policy/dashboard`, out: `${O}/portfolio/logout` };

const expected = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'expected.json'), 'utf8')) as { fixtures: { file: string; holdings?: { holdings: unknown[] } }[] };
const held = (f: string) => expected.fixtures.find((x) => x.file === f)!.holdings!.holdings;

const page = (file: string): FakePage => ({ html: fs.readFileSync(path.join(FIXTURES, 'mobile', file), 'utf8'), title: 'Tata AIA Life Insurance' });

function host(clock: FakeClock, dashboard = 'dashboard.html'): FakeHost {
  return new FakeHost({
    pages: {
      [URL_.login]: page('login.html'),
      [URL_.dashboard]: page(dashboard),
      // The dashboard once the KYC popup is closed.
      'tata:dashboard': page('dashboard.html'),
      'tata:menu-open': page('menu-open.html'),
      'tata:logout-confirm': page('logout-confirm.html'),
      [URL_.out]: page('logged-out.html'),
    },
    clicks: {
      // One Next.js route: the menu and the confirmation are redraws in place on the dashboard's URL.
      [URL_.dashboard]: {
        [SEL.kycClose]: { morph: 'tata:dashboard' },
        [SEL.menu]: { morph: 'tata:menu-open' },
        [SEL.logout]: { morph: 'tata:logout-confirm' },
        [SEL.logoutYes]: { goto: URL_.out },
      },
    },
    redirects: {},
    // user_types: the app never asks for the saved login name, and there is no date of birth to ask for.
    secrets: fixedSecrets({}),
    clock,
  });
}

/** The KYC popup alone, cut from its hand-written dashboard page. */
const KYC_POPUP = (() => {
  const html = page('dashboard-kyc.html').html;
  return html.slice(html.lastIndexOf('<div role="presentation" class="MuiModal-root"'), html.lastIndexOf('</body>'));
})();

const login = (overrides: Partial<LoginTarget> = {}): LoginTarget => ({ id: 'tata-1', provider: 'tata_aia', label: 'Tata AIA Life', loginMode: 'user_types', memberId: 'member-1', ...overrides });

function rig(dashboard?: string) {
  const r = adapterRig({ adapter: tataAiaAdapter, host: (c) => host(c, dashboard), logins: [login()] });
  // The person types the mobile number or email, the date of birth and the OTP on the portal's page.
  void r.clock.sleep(20_000).then(() => {
    if (r.host.currentUrl === URL_.login) r.host.userNavigate(URL_.dashboard);
  });
  return r;
}

describe('Tata AIA Life end to end (user_types, phone width)', () => {
  it('the person signs in; the app reads every policy on the dashboard on the record date, then logs out', async () => {
    const r = rig();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves).toEqual([
      { runId: summary.runId, recordDate: '2026-12-05', loginId: 'tata-1', memberId: 'member-1', provider: 'tata_aia', target: 'holdings', holdings: held('mobile/dashboard.html') },
    ]);
    expect(fills(r.host)).toEqual([]);
    // Nothing on a signed-in page is tapped but the menu, Logout and its Yes.
    expect(r.host.clicks()).toEqual([SEL.menu, SEL.logout, SEL.logoutYes]);
    expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([URL_.login]);
    expect(r.host.currentUrl).toBe(URL_.out);
  });

  it('the KYC popup on the dashboard: the app closes it with its close icon only, then reads and logs out', async () => {
    const r = rig('dashboard-kyc.html');
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves.map((s) => s.holdings)).toEqual([held('mobile/dashboard.html')]);
    expect(r.host.clicks()).toEqual([SEL.kycClose, SEL.menu, SEL.logout, SEL.logoutYes]);
    expect(fills(r.host)).toEqual([]);
  });

  it('the KYC popup showing again after the read: closed the same way, and the logout goes on', async () => {
    const r = rig();
    // The portal draws the popup again over the dashboard once the policies are saved.
    const save = r.sink.saveHoldings.bind(r.sink);
    r.sink.saveHoldings = async (s) => {
      await save(s);
      r.host.pageOverlay(KYC_POPUP);
    };
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.host.clicks()).toEqual([SEL.kycClose, SEL.menu, SEL.logout, SEL.logoutYes]);
    expect(r.host.currentUrl).toBe(URL_.out);
  });

  for (const name of ['kyc-other', 'kyc-stacked', 'count-off', 'lapsed', 'ulip', 'monthly-word', 'off-schedule', 'same-last4', 'new-figure']) {
    it(`dashboard-${name}: the whole read is refused and nothing is saved`, async () => {
      const r = rig(`dashboard-${name}.html`);
      const summary = await r.run();
      expect(stepCodes(summary)[0]).toBe('login=done');
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves).toEqual([]);
      // The logout still runs after a refused read, except under a popup: nothing is tapped there.
      expect(r.host.clicks()).toEqual(name.startsWith('kyc-') ? [] : [SEL.menu, SEL.logout, SEL.logoutYes]);
    });
  }
});
