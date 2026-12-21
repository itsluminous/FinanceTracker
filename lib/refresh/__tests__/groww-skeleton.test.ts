/** The Groww reader's registry entry, its refusal holding and the capture's email check. */
import * as fs from 'fs';
import * as path from 'path';
import { GROWW_ENTRY, GROWW_UNREADABLE, growwAdapter, holdsEmail } from '../adapters/groww';
import { typedEntryProviders, typedRegistryCategories } from '@/lib/providers/registry';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';
import { parsePage } from '../testing/fixture-harness';

describe('the Groww login (email, login password, OTP, PIN)', () => {
  const at = (file: string, url: string) => parsePage(url, fs.readFileSync(path.join(__dirname, '../__fixtures__/groww/mobile', file), 'utf8'));
  it('keeps the vault\'s password field as the PIN, and the login password in its own field', () => {
    expect(GROWW_ENTRY.secretFields.map((f) => [f.field, f.label])).toEqual([
      ['username', 'providers.field.email'],
      ['login_password', 'providers.field.password'],
      ['password', 'providers.field.pin'],
    ]);
    expect(growwAdapter.handsOverAfterFill).toBeUndefined();
  });

  it('names one saved field per sign-in step, and never types the PIN into a field', () => {
    const email = at('login-email.html', 'https://groww.in/login');
    expect(growwAdapter.loginForm(email, growwAdapter.classify(email))).toEqual({ username: 'input#login_email1', submit: 'button.mint-btn-default' });
    const pass = at('login-password.html', 'https://groww.in/login');
    expect(growwAdapter.loginForm(pass, growwAdapter.classify(pass))).toEqual({ loginPassword: 'input#login_password1[type="password"]', submit: 'button.mint-btn-default' });
    const pin = at('pin.html', 'https://groww.in/login/enter');
    const pinForm = growwAdapter.loginForm(pin, growwAdapter.classify(pin));
    expect(pinForm?.password).toBeUndefined();
    expect(pinForm?.passwordKeys).toHaveLength(10);
    pinForm?.passwordKeys?.forEach((k, d) => expect(pin.doc.querySelector(k)?.id).toBe(`numpad98Id${d}`));
    expect(pin.doc.querySelectorAll(pinForm?.submit as string)).toHaveLength(1);
    // The OTP step is a code on the keypad, not a login field.
    const otp = at('otp.html', 'https://groww.in/login/device-register');
    expect(growwAdapter.loginForm(otp, growwAdapter.classify(otp))).toBeNull();
    expect(growwAdapter.otpForm(otp, growwAdapter.classify(otp))?.keys).toHaveLength(10);
  });

  it('taps Groww\'s own sign-in buttons only in auto, each once on its page', () => {
    const landing = at('landing.html', 'https://groww.in/');
    const c = growwAdapter.classify(landing);
    expect(growwAdapter.next({ kind: 'login', mode: 'auto' }, landing, c)).toMatchObject({ type: 'click', label: 'Log in' });
    expect(growwAdapter.next({ kind: 'login', mode: 'autofill' }, landing, c)).toEqual({ type: 'needs_user', kind: 'login' });
    const sel = (growwAdapter.next({ kind: 'login', mode: 'auto' }, landing, c) as { selector: string }).selector;
    expect(growwAdapter.next({ kind: 'login', mode: 'auto', tapped: [sel] }, landing, c)).toEqual({ type: 'needs_user', kind: 'login' });
    const login = at('login.html', 'https://groww.in/login');
    expect(growwAdapter.next({ kind: 'login', mode: 'auto' }, login, growwAdapter.classify(login))).toMatchObject({ type: 'click', label: 'Use other email ID' });
    const otp = at('otp.html', 'https://groww.in/login/device-register');
    expect(growwAdapter.next({ kind: 'login', mode: 'auto' }, otp, growwAdapter.classify(otp))).toEqual({ type: 'needs_user', kind: 'otp' });
    expect(growwAdapter.next({ kind: 'login', mode: 'autofill' }, otp, growwAdapter.classify(otp))).toEqual({ type: 'needs_user', kind: 'login' });
  });
});

describe('the Groww reader file', () => {
  it('is ported on one Groww origin, run by its adapter, with bonds and US stocks left to be typed in', () => {
    expect(GROWW_ENTRY.reader).toBe('ported');
    expect(GROWW_ENTRY.origins).toEqual(['https://groww.in']);
    expect(GROWW_ENTRY.loginUrl).toBe('https://groww.in/');
    expect(GROWW_ENTRY.maxLoginMode).toBe('auto');
    expect(ADAPTER_CODE[GROWW_ENTRY.id]).toBe(growwAdapter);
    expect(GROWW_ENTRY.typedCategories).toEqual(['bonds', 'us_stocks']);
    expect(typedRegistryCategories(GROWW_ENTRY)).toEqual(['bonds', 'us_stocks']);
    expect(typedEntryProviders().map((p) => p.id)).toContain('groww');
  });

  it('gives a holding the engine refuses when a read is in doubt', () => {
    expect(() => cleanHoldings([GROWW_UNREADABLE], 'holdings')).toThrow(/layout_changed/);
  });

  it('finds an email address in a capture, but not the placeholder or an image name', () => {
    for (const t of [
      'mail zz.person@example.com here',
      'href="mailto:zz@zz.example"',
      '<b>A.B@example.in</b>',
      'zz*****@example.com',
      'zz.person&#64;example.com',
      'zz.person&#x40;example.com',
      '<span>zz.person</span>@<span>example.com</span>',
      'zz.person<wbr>@example.com',
      'zz.person%40example.com',
    ])
      expect(holdsEmail(t)).toBe(true);
    for (const t of ['aaaa@aaaa.aaa', 'AAAA@AAAA.AAA', 'srcset="/img/logo@2x.png 2x"', 'icon@3x.webp', 'no address', '@media (min-width: 0)']) expect(holdsEmail(t)).toBe(false);
    // A long run of address characters is read in linear time.
    const start = Date.now();
    expect(holdsEmail('a'.repeat(200_000))).toBe(false);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('keeps no real page in its fixtures, not even a scrubbed one', () => {
    const dir = path.join(__dirname, '../__fixtures__/groww');
    if (!fs.existsSync(dir)) return;
    expect(fs.existsSync(path.join(dir, 'real'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(false);
  });
});
