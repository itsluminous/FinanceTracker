/** The Groww reader file before its pages are captured: planned, loaded nowhere, and refused if used. */
import * as fs from 'fs';
import * as path from 'path';
import { GROWW_ENTRY, GROWW_UNREADABLE, holdsEmail } from '../adapters/groww';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';

describe('the Groww reader file', () => {
  it('stays planned with no origins, and no adapter runs it, until its reader is built', () => {
    expect(GROWW_ENTRY.reader).toBe('planned');
    expect(GROWW_ENTRY.origins).toEqual([]);
    expect(GROWW_ENTRY.loginUrl).toBeNull();
    expect(ADAPTER_CODE[GROWW_ENTRY.id]).toBeUndefined();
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
