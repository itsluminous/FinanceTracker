/** The MF Central reader file: ported with its one origin, refused when in doubt, and no real page in its fixtures. */
import * as fs from 'fs';
import * as path from 'path';
import { MFCENTRAL_ENTRY, MFCENTRAL_UNREADABLE } from '../adapters/mfcentral';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';

describe('the MF Central reader file', () => {
  it('is ported with the one origin its pages load from, and the app runs it', () => {
    expect(MFCENTRAL_ENTRY.reader).toBe('ported');
    expect(MFCENTRAL_ENTRY.origins).toEqual(['https://app.mfcentral.com']);
    expect(MFCENTRAL_ENTRY.loginUrl).toBe('https://app.mfcentral.com/investor/signin');
    expect(MFCENTRAL_ENTRY.maxLoginMode).toBe('user_types');
    expect(ADAPTER_CODE[MFCENTRAL_ENTRY.id]?.provider).toBe('mf_central');
  });

  it('is offered for mutual funds only: it reads no gold fund', () => {
    expect(MFCENTRAL_ENTRY.categories).toEqual(['mutual_funds']);
  });

  it('gives a holding the engine refuses when a read is in doubt', () => {
    expect(() => cleanHoldings([MFCENTRAL_UNREADABLE], 'holdings')).toThrow();
  });

  it('keeps no real page in its fixtures, not even a scrubbed one', () => {
    const dir = path.join(__dirname, '../__fixtures__/mfcentral');
    if (!fs.existsSync(dir)) return;
    expect(fs.existsSync(path.join(dir, 'real'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'real.json'))).toBe(false);
  });
});
