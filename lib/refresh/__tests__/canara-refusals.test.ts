/**
 * Canara's refusals through the engine: each made-up page breaks one rule, and that list alone is
 * refused. Kept apart from canara-engine.test.ts so one test file does not parse so many pages that
 * its worker runs out of memory (jsdom keeps parsed pages alive).
 */
import { canaraAdapter as adapter } from '../adapters/canara';
import { adapterRig } from '../testing/adapter-rig';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { canaraHost, canaraLogin, canaraPerson, type CanaraScenario } from '../testing/canara-scenario';

blockNetwork();

function canaraRig(sc: CanaraScenario = {}) {
  const r = adapterRig({ adapter, host: (c) => canaraHost(c, sc), logins: [canaraLogin()] });
  canaraPerson(r.clock, r.host);
  return r;
}

describe('Canara refusals end to end', { timeout: 30_000 }, () => {
  it.each([
    'accounts-mismatch.html',
    'accounts-count.html',
    'accounts-counts-differ.html',
    'accounts-unknown-type.html',
    'accounts-title-differs.html',
    'accounts-bad-number.html',
    'accounts-bad-amount.html',
    'accounts-duplicate.html',
    'accounts-empty.html',
  ])('refuses the balances on %s: layout_changed, the deposits still read', async (file) => {
    const r = canaraRig({ accounts: `mobile/${file}` });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=failed(layout_changed)', 'read:deposits=done']);
    expect(r.sink.saves.map((s) => s.target)).toEqual(['deposits']);
  });

  it.each(['deposits-mismatch.html', 'deposits-count.html', 'deposits-bad-date.html', 'deposits-no-suffix.html', 'deposits-negative.html', 'deposits-duplicate.html'])(
    'refuses the deposits on %s, the balances still save',
    async (file) => {
      const r = canaraRig({ deposits: `mobile/${file}` });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=failed(layout_changed)']);
      expect(r.sink.saves.map((s) => s.target)).toEqual(['balances']);
    },
  );
});
