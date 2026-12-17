/**
 * CDSL Easi (myEasi): the investor site of Central Depository Services.
 *
 * Everything specific to this site lives in this file and in __fixtures__/cdsl. The checks that do
 * not depend on the site's pages (ISINs, units times price, section totals) are shared with the
 * other depository in lib/refresh/demat.ts. The page part (classify, next, logout, selectors) is
 * written from kupraki's scrubbed capture of the site once he has saved it. Until then this file
 * reads nothing: the provider is 'planned' in lib/providers/registry.ts, so no page loads for it and
 * it is not in adapters/index.ts.
 *
 * No real page goes into git, not even a scrubbed one (kupraki, 2026-12-17). The fixtures, when
 * the reader is built, are pages written by hand in the real pages' shape, with made-up names,
 * ISINs, numbers and dates. The real pages stay outside the repo and are checked only by a local test that reads
 * their folder from CDSL_CAPTURE_DIR and skips without it.
 *
 * Rules kept here, not in the engine:
 * - user_types only: the person types every login field on the site's own page. The app fills nothing.
 * - Only the signed-in person's own demat accounts are saved. A joint account where someone else
 *   is the first holder counts toward a total but is not saved, so it is never counted twice.
 * - One holding per security per demat account: a share (kind demat_share, category direct_equity)
 *   or a bond (kind demat_bond, category bonds), with its units, price and value. Mutual fund units,
 *   ETFs and gold bonds count toward a total and are not saved.
 * - A read is saved whole or not at all. A section in doubt (readDematSection gives null) refuses
 *   the whole read with the UNREADABLE holding below, never only that section: the sink closes a
 *   position a read no longer shows (saveMyHoldings), so a section left out would read as sold.
 * - Pledge, transfer, e-DIS, nominee, profile and statement request pages are never opened.
 */
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { HoldingRead } from '../types';

/** The registry's entry: origins, login page and limits come from there once the reader is built. */
export const CDSL_ENTRY: ProviderEntry = (() => {
  const e = providerById('cdsl');
  if (!e) throw new Error('cdsl is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const CDSL_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'demat_share', label: 'Share', valuePaise: NaN };
