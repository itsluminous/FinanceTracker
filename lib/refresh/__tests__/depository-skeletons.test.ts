/** The CDSL and NSDL reader files before their pages are captured: planned, loaded nowhere, and refused if used. */
import * as fs from 'fs';
import * as path from 'path';
import { CDSL_ENTRY, CDSL_UNREADABLE } from '../adapters/cdsl';
import { NSDL_ENTRY, NSDL_UNREADABLE } from '../adapters/nsdl';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';

describe('the depository reader files', () => {
  it('stay planned with no origins, and no adapter runs them, until their reader is built', () => {
    for (const e of [CDSL_ENTRY, NSDL_ENTRY]) {
      if (e.reader !== 'planned') continue;
      expect(e.origins).toEqual([]);
      expect(ADAPTER_CODE[e.id]).toBeUndefined();
    }
  });

  it('give a holding the engine refuses when a read is in doubt', () => {
    for (const h of [CDSL_UNREADABLE, NSDL_UNREADABLE]) expect(() => cleanHoldings([h], 'holdings')).toThrow();
  });

  it('keep no real page in their fixtures, not even a scrubbed one', () => {
    for (const p of ['cdsl', 'nsdl', 'protean']) {
      const dir = path.join(__dirname, '../__fixtures__', p);
      if (!fs.existsSync(dir)) continue;
      expect(fs.existsSync(path.join(dir, 'real'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(false);
    }
  });
});
