/**
 * Aditya Birla Sun Life (ABSLI): the customer portal of Aditya Birla Sun Life Insurance, for the
 * endowment plans of a family member.
 *
 * Everything specific to this insurer lives in this file and in __fixtures__/absli. The value
 * rule (premiums paid so far) is shared and lives in lib/refresh/endowment.ts. The page part
 * (classify, next, logout, selectors) is written from a scrubbed capture of the portal
 * once it is saved (absli-capture-prompt.md, saved to ~/repo/absli-capture). Until then
 * this file reads nothing: the provider is 'planned' in lib/providers/registry.ts, so no page
 * loads for it and it is not in adapters/index.ts.
 *
 * No real page goes into git, not even a scrubbed one (kupraki, 2026-12-17). The real pages are
 * checked only by a local test that reads their folder from ABSLI_CAPTURE_DIR and skips without it.
 *
 * Rules kept here, not in the engine:
 * - user_types only: the person types the registered mobile number, the life insured's date of
 *   birth and the OTP on the insurer's own page. The app fills nothing and saves no date of birth.
 * - One holding per policy (kind endowment_policy), its ref the last 4 digits of the policy number.
 * - The plans are saved under the member profile of the person who holds them, who signs in to
 *   the app as themselves. The sink refuses a login that reads for another member.
 * - A policy whose page shows a frequency or premium change is passed with scheduleChanged, so the
 *   rule refuses it.
 * - A read is saved whole or not at all: one policy in doubt refuses the read with the UNREADABLE
 *   holding below, because the sink closes a policy a read no longer shows.
 * - Pay, renew, revive, loan, surrender, partial withdrawal, fund switch, nominee, bank, address or
 *   contact change and service request pages are never opened. A popup is accepted only when its
 *   text and button are listed in DECISIONS.md as confirming existing details; any other stops the read.
 */
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { PolicyState, PremiumFrequency } from '../endowment';
import { kindLabel } from '../holdings';
import type { HoldingRead } from '../types';

/** The registry's entry: origins, login page and limits come from there once the reader is built. */
export const ABSLI_ENTRY: ProviderEntry = (() => {
  const e = providerById('aditya_birla_sun_life');
  if (!e) throw new Error('aditya_birla_sun_life is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const ABSLI_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'endowment_policy', label: kindLabel('endowment_policy'), valuePaise: NaN };

/**
 * Premium frequency words, as readWord (endowment.ts) normalises them. Provisional: the common
 * insurer words only, to be checked against the capture. A word not here refuses the plan.
 */
export const ABSLI_FREQUENCY: Readonly<Record<string, PremiumFrequency>> = {
  annual: 'yearly',
  yearly: 'yearly',
  'half yearly': 'half_yearly',
  'semi annual': 'half_yearly',
  quarterly: 'quarterly',
  monthly: 'monthly',
};

/**
 * Policy status words. Provisional, as above. "Paid up" here means premiums stopped with reduced
 * cover, so it is refused. The word for "every premium paid, cover running" is added only from the
 * capture, since a guess there would count a plan as complete.
 */
export const ABSLI_STATUS: Readonly<Record<string, PolicyState>> = {
  'in force': 'premiums_due',
  inforce: 'premiums_due',
  active: 'premiums_due',
  lapsed: 'lapsed',
  'paid up': 'paid_up',
  surrendered: 'surrendered',
  matured: 'matured',
};
