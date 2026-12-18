/**
 * Groww (groww.in): stocks, ETFs and gold bonds in Groww's demat, and mutual funds.
 *
 * Everything specific to Groww lives in this file and in __fixtures__/groww. The checks that do not
 * depend on its pages (ISINs, units times price, a section's total to the paisa) are shared with
 * the other demat readers in lib/refresh/demat.ts.
 *
 * The page part (classify, next, logout, selectors) is written from kupraki's scrubbed capture of
 * Groww's pages once he has saved it (groww-capture-prompt.md in the task's evidence). Until then
 * this file reads nothing: Groww is 'planned' in lib/providers/registry.ts, so no page loads for it,
 * and it is not in adapters/index.ts. No real page goes into git, not even a scrubbed one
 * (kupraki, 2026-12-17). The fixtures, when the reader is built, are pages written by hand in the
 * real pages' shape with made-up values, and the real pages are checked only by a local test that
 * reads their folder from GROWW_CAPTURE_DIR and skips without it.
 *
 * Rules kept here, not in the engine:
 * - user_types only (registry maxLoginMode). The person types the email or phone, any OTP and the
 *   PIN, and taps Groww's buttons. The app fills nothing and sends no key.
 * - Groww is a trading and investing site. The reader taps only what it must to reach each holdings
 *   page and to log out. It never taps a holding's row or name (it opens a page with Buy and Sell
 *   or Invest and Redeem), an order, SIP, redeem, withdraw, add money or pledge control, a search,
 *   a download or a setting. A shown order, SIP, payment or other dialog stops the step.
 * - Only the signed-in person's own holdings are read, and the sink saves them only for that
 *   person's own member.
 * - Groww's holdings sit on separate pages (stocks, mutual funds), each with its own total. They are
 *   read as the parts of one read (ProviderAdapter.sections), so the sink, which closes a position
 *   a read no longer shows (saveMyHoldings), only ever compares whole reads. Any part in doubt
 *   refuses the whole read with GROWW_UNREADABLE.
 * - US stocks are not read (kupraki has not chosen how a dollar value becomes rupees).
 */
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { HoldingRead } from '../types';

/** The registry's entry: origins, login page and limits come from there once the reader is built. */
export const GROWW_ENTRY: ProviderEntry = (() => {
  const e = providerById('groww');
  if (!e) throw new Error('groww is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const GROWW_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'demat_share', label: 'Share', valuePaise: NaN };
