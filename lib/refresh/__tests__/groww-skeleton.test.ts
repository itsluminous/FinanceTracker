/** The Groww reader file before its pages are captured: planned, loaded nowhere, and refused if used. */
import * as fs from 'fs';
import * as path from 'path';
import { GROWW_ENTRY, GROWW_UNREADABLE } from '../adapters/groww';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';

describe('the Groww reader file', () => {
  it('stays planned with no origins, and no adapter runs it, until its reader is built', () => {
    if (GROWW_ENTRY.reader !== 'planned') return;
    expect(GROWW_ENTRY.origins).toEqual([]);
    expect(GROWW_ENTRY.loginUrl).toBeNull();
    expect(ADAPTER_CODE[GROWW_ENTRY.id]).toBeUndefined();
  });

  it('gives a holding the engine refuses when a read is in doubt', () => {
    expect(() => cleanHoldings([GROWW_UNREADABLE], 'holdings')).toThrow();
  });

  it('keeps no real page in its fixtures, not even a scrubbed one', () => {
    const dir = path.join(__dirname, '../__fixtures__/groww');
    if (!fs.existsSync(dir)) return;
    expect(fs.existsSync(path.join(dir, 'real'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(false);
  });
});
