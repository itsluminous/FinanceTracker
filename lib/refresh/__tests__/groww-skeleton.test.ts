/** The Groww reader's registry entry, its refusal holding and the capture's email check. */
import * as fs from 'fs';
import * as path from 'path';
import { GROWW_ENTRY, GROWW_UNREADABLE, growwAdapter, holdsEmail } from '../adapters/groww';
import { typedEntryProviders, typedRegistryCategories } from '@/lib/providers/registry';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';
import { parsePage } from '../testing/fixture-harness';

describe('the Groww login (typing only)', () => {
  it('never maps the saved PIN onto Groww\'s login password: the vault\'s password field is the PIN', () => {
    expect(GROWW_ENTRY.secretFields.find((f) => f.field === 'password')?.label).toBe('providers.field.pin');
    for (const file of ['login-password.html', 'login-email.html', 'pin.html']) {
      const p = parsePage('https://groww.in/login', fs.readFileSync(path.join(__dirname, '../__fixtures__/groww/mobile', file), 'utf8'));
      const form = growwAdapter.loginForm(p, growwAdapter.classify(p));
      expect(form?.password).toBeUndefined();
      // The email page still gives its form, so the check above is not passing on a null form.
      if (file === 'login-password.html') expect(Object.keys(form ?? {}).sort()).toEqual(['submit', 'username']);
    }
    expect(growwAdapter.handsOverAfterFill).toBeUndefined();
  });
});

describe('the Groww reader file', () => {
  it('is ported on one Groww origin, run by its adapter, with bonds and US stocks left to be typed in', () => {
    expect(GROWW_ENTRY.reader).toBe('ported');
    expect(GROWW_ENTRY.origins).toEqual(['https://groww.in']);
    expect(GROWW_ENTRY.loginUrl).toBe('https://groww.in/');
    expect(GROWW_ENTRY.maxLoginMode).toBe('user_types');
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
