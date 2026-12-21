/**
 * CapacitorRefreshHost.typeKeys: a code or the saved PIN tapped on a site's own number keypad
 * (Groww), one native click per digit, under the login lock. Over the fake BankWebView plugin and a
 * hand-written Groww PIN page (made-up values). No network.
 */
import * as fs from 'fs';
import * as path from 'path';
import { growwAdapter } from '../../adapters/groww';
import { FakeClock } from '../../clock';
import { KeypadInterruptedError, TargetRefusedError, type ActGuard } from '../../host';
import { secretRef, type SecretResolver } from '../../secrets';
import { FakeHost, fixedSecrets } from '../../testing/fake-host';
import { blockNetwork } from '../../testing/network-guard';
import { CapacitorRefreshHost } from '..';
import { FakeBankWebViewPlugin } from '../testing/fake-plugin';

blockNetwork();

const PIN_URL = 'https://groww.in/login/enter';
const PIN_HTML = fs.readFileSync(path.join(__dirname, '../../__fixtures__/groww/mobile/pin.html'), 'utf8');
const KEYS = Array.from({ length: 10 }, (_, d) => `div.tfaep54OtpComponent div.otpInput88Numpad div[id="numpad98Id${d}"]`);
/** Made-up PIN. */
const PIN = '4826';

function setup(o: { afterFirstKey?: string } = {}) {
  const clock = new FakeClock();
  const fake = new FakeHost({
    pages: { [PIN_URL]: { html: PIN_HTML, title: 'Groww' }, 'https://groww.in/login': { html: '<html><body></body></html>', title: 'Groww' } },
    clicks: o.afterFirstKey ? { [PIN_URL]: { [KEYS[Number(PIN[0])]]: { goto: o.afterFirstKey } } } : {},
    secrets: fixedSecrets({}),
    clock,
  });
  const plugin = new FakeBankWebViewPlugin(fake);
  plugin.interactive = true;
  const resolved: string[] = [];
  const base = fixedSecrets({ 'login-1': { password: PIN } });
  const secrets: SecretResolver = {
    async resolve(ref, signal) {
      resolved.push(ref.field);
      return base.resolve(ref, signal);
    },
  };
  const host = new CapacitorRefreshHost({ plugin, adapters: [growwAdapter], secrets, clock });
  return { fake, plugin, host, resolved };
}

async function guardFor(host: CapacitorRefreshHost): Promise<ActGuard> {
  const s = await host.snapshot();
  return { origin: new URL(s.url).origin, loadId: s.loadId, navSeq: s.navSeq, blockers: growwAdapter.blockers };
}

describe('CapacitorRefreshHost.typeKeys', () => {
  it('taps the saved PIN digit by digit on the keypad, each tap under the lock, and gives the page back', async () => {
    const { host, plugin, resolved } = setup();
    await host.navigate(PIN_URL, null);
    const g = await guardFor(host);
    plugin.acts.length = 0;
    await host.typeKeys(KEYS, secretRef('login-1', 'password'), g);
    expect(plugin.acts.map((a) => a.selector)).toEqual(Array.from(PIN, (d) => KEYS[Number(d)]));
    expect(plugin.acts.every((a) => a.method === 'click' && a.requireLock && !a.touchesReachPage)).toBe(true);
    expect(resolved).toEqual(['password']);
    expect(plugin.loginLocked).toBe(false);
    // The PIN never crossed the bridge as a value: only the selectors of its keys.
    expect(plugin.calls.map((c) => c.json).join(' ')).not.toContain(`"${PIN}"`);
  });

  it('a value that is not all digits, or a keypad without ten keys, taps nothing', async () => {
    const { host, plugin } = setup();
    await host.navigate(PIN_URL, null);
    const g = await guardFor(host);
    plugin.acts.length = 0;
    await expect(host.typeKeys(KEYS, '12a4', g)).rejects.toBeInstanceOf(TargetRefusedError);
    await expect(host.typeKeys(KEYS.slice(0, 9), '1234', g)).rejects.toBeInstanceOf(TargetRefusedError);
    expect(plugin.acts).toEqual([]);
    expect(plugin.loginLocked).toBe(false);
  });

  it('a keypad with a repeated or empty key is refused before the lock is taken or the value resolved', async () => {
    const { host, plugin, resolved } = setup();
    await host.navigate(PIN_URL, null);
    const g = await guardFor(host);
    plugin.acts.length = 0;
    plugin.calls.length = 0;
    await expect(host.typeKeys([...KEYS.slice(0, 9), KEYS[0]], secretRef('login-1', 'password'), g)).rejects.toBeInstanceOf(TargetRefusedError);
    await expect(host.typeKeys([...KEYS.slice(0, 9), ''], secretRef('login-1', 'password'), g)).rejects.toBeInstanceOf(TargetRefusedError);
    expect(plugin.acts).toEqual([]);
    expect(plugin.calls.filter((c) => c.method === 'setLoginLock')).toEqual([]);
    expect(resolved).toEqual([]);
  });

  it('a page that changes after the first key stops the entry as KeypadInterruptedError, never a plain page change', async () => {
    const { fake, host, plugin } = setup({ afterFirstKey: 'https://groww.in/login' });
    await host.navigate(PIN_URL, null);
    const g = await guardFor(host);
    await expect(host.typeKeys(KEYS, secretRef('login-1', 'password'), g)).rejects.toBeInstanceOf(KeypadInterruptedError);
    // One key reached the page; the next was refused by the guard, and nothing after it was tried.
    expect(fake.log.filter((a) => a.op === 'click')).toHaveLength(1);
    expect(fake.log.filter((a) => a.op === 'refused')).toHaveLength(1);
    expect(plugin.loginLocked).toBe(false);
  });
});
