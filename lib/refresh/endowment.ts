/**
 * The value of an endowment plan, as kupraki counts it: the premiums paid so far.
 *
 * Insurer sites show the plan's premium, how often it is paid, when the cover started and, on most
 * sites, the next due date. None of the sites researched shows a running total of premiums paid
 * (pf-p3-endowment sources.md). So the value is the number of premium due dates from the start
 * (risk commencement) date up to and including the day of the read, capped at the premium paying
 * term, times the instalment premium.
 *
 * The page's own figures win when it shows them. A next due date counts the due dates before it,
 * so a premium paid early counts and one still unpaid in its grace period does not. A count of
 * premiums paid, or a total paid, must agree with the dates, or the plan is refused.
 *
 * Anything this rule cannot decide refuses the plan rather than guess: a plan that is lapsed,
 * paid-up, surrendered, matured or in an unknown state, a frequency it does not know, a due date
 * that is not on the plan's schedule, a premium overdue past its grace period, figures that
 * disagree, or a plan whose frequency or premium changed during its life (the count times
 * today's premium would then be wrong, so the reader must set scheduleChanged when the page
 * shows such a change). Pure: no clock, no page, no I/O. The day of the read is passed in: it is
 * the run's record date (the device's local day), never a UTC date, or a due date that falls
 * today would count one premium short until 05:30 in India.
 *
 * The instalment is the figure the page shows as one premium. If it includes tax or riders and
 * that part changed during the plan's life, the count times today's instalment is off, so the
 * reader passes scheduleChanged when the page shows such a change. A shown total paid must be a
 * whole number of today's instalments, or the plan is refused. The capture says which premium
 * figure each insurer shows. Tax: the value counts the premium as the page shows it, tax and all
 * if the page's figure includes it. Tata AIA's dashboard shows "Premium Amount" with no tax line,
 * so whether it includes GST, and whether the value should, is kupraki's call (FINDINGS.md). A
 * past change in that tax is a change of instalment the page does not show, so the count is off
 * by it until kupraki decides.
 *
 * A plan in force at the end of its paying term with no next due date is refused unless the page
 * says every premium is paid (premiums_complete). So the capture must show the word a fully paid
 * plan carries before a reader maps it. Surrendered and matured plans are refused as doubt, like
 * lapsed ones. Whether a reader should instead save 0 for them is for kupraki to decide.
 *
 * Insurer-specific words (what a page calls a status or a frequency) stay in each insurer's
 * adapter file. This file only knows the rule.
 */

import { kindLabel } from './holdings';
import type { HoldingRead } from './types';

/** How often the premium is paid. A single premium, or any other frequency, is refused. */
export const PREMIUM_FREQUENCIES = ['yearly', 'half_yearly', 'quarterly', 'monthly'] as const;
export type PremiumFrequency = (typeof PREMIUM_FREQUENCIES)[number];

const MONTHS_APART: Readonly<Record<PremiumFrequency, number>> = { yearly: 12, half_yearly: 6, quarterly: 3, monthly: 1 };

/**
 * Days after a due date during which a premium may still be paid (IRDAI: 15 days for monthly
 * premiums, 30 for the rest). A next due date older than this means the plan is behind.
 */
const GRACE_DAYS: Readonly<Record<PremiumFrequency, number>> = { yearly: 30, half_yearly: 30, quarterly: 30, monthly: 15 };

/**
 * The plan's state, as the adapter reads it from the page.
 * - premiums_due: in force, more premiums to come.
 * - premiums_complete: in force, every premium of the paying term paid (the cover runs on).
 * Every other state is refused.
 */
export const POLICY_STATES = ['premiums_due', 'premiums_complete', 'lapsed', 'paid_up', 'surrendered', 'matured', 'unknown'] as const;
export type PolicyState = (typeof POLICY_STATES)[number];

/** The longest premium paying term accepted, in years. */
const MAX_TERM_YEARS = 100;

export interface EndowmentFacts {
  /** Risk commencement date, ISO YYYY-MM-DD. */
  startDate: string;
  /** A word from PREMIUM_FREQUENCIES; anything else is refused. */
  frequency: string;
  /** One instalment premium, in whole paise, as the page shows it. */
  instalmentPaise: number;
  /** Premium paying term in whole years, or null when the page does not show it. */
  payingTermYears: number | null;
  state: PolicyState;
  /** The next premium due date the page shows, ISO, or null. */
  nextDueDate?: string | null;
  /** The number of premiums the page says are paid, or null. */
  paidCount?: number | null;
  /** The total premiums paid the page shows, in paise, or null. */
  paidTotalPaise?: number | null;
  /**
   * True when the page shows that the frequency or the instalment premium changed during the
   * plan's life (a mode change, a rider added or dropped). The rule then refuses: it cannot tell
   * what each earlier premium was.
   */
  scheduleChanged?: boolean | null;
}

/** Why a plan was refused. Value-free codes only: never a date, an amount or page text. */
export const ENDOWMENT_REFUSALS = [
  'bad_input',
  'not_in_force',
  'not_started',
  'frequency_unknown',
  'term_unknown',
  'due_date_off_schedule',
  'overdue',
  'figures_disagree',
  'schedule_changed',
] as const;
export type EndowmentRefusal = (typeof ENDOWMENT_REFUSALS)[number];

export type EndowmentValue =
  | { ok: true; instalments: number; valuePaise: number }
  | { ok: false; reason: EndowmentRefusal };

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Ymd {
  y: number;
  m: number; // 1..12
  d: number;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** A real calendar date in ISO form, or null. */
function parseIso(s: unknown): Ymd | null {
  if (typeof s !== 'string') return null;
  const x = ISO.exec(s);
  if (!x) return null;
  const y = Number(x[1]);
  const m = Number(x[2]);
  const d = Number(x[3]);
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

function iso({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * `start` plus `months` months, counted from the start every time (never from the previous due
 * date), so a plan that starts on the 31st falls due on the last day of a shorter month and goes
 * back to the 31st after it. 29 February falls due on 28 February in other years.
 */
export function addMonthsClamped(start: string, months: number): string {
  const s = parseIso(start);
  if (!s || !Number.isSafeInteger(months) || months < 0) throw new Error('bad date or month count');
  const index = s.m - 1 + months;
  const y = s.y + Math.floor(index / 12);
  const m = (index % 12) + 1;
  return iso({ y, m, d: Math.min(s.d, daysInMonth(y, m)) });
}

function addDays(date: string, days: number): string {
  const p = parseIso(date) as Ymd;
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return iso({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
}

/** The premium due dates of a plan, from its start: due date `i` (from 0). */
export function dueDate(startDate: string, frequency: PremiumFrequency, i: number): string {
  return addMonthsClamped(startDate, i * MONTHS_APART[frequency]);
}

const refuse = (reason: EndowmentRefusal): EndowmentValue => ({ ok: false, reason });

function isFrequency(x: unknown): x is PremiumFrequency {
  return typeof x === 'string' && (PREMIUM_FREQUENCIES as readonly string[]).includes(x);
}

/**
 * Premiums paid so far on `today` (ISO, the day of the read), and their total, or why the plan
 * cannot be valued. See the file comment for the rule.
 */
export function endowmentValue(f: EndowmentFacts, today: string): EndowmentValue {
  if (!f || typeof f !== 'object') return refuse('bad_input');
  if (!parseIso(today) || !parseIso(f.startDate)) return refuse('bad_input');
  if (!(POLICY_STATES as readonly string[]).includes(f.state)) return refuse('bad_input');
  if (f.state !== 'premiums_due' && f.state !== 'premiums_complete') return refuse('not_in_force');
  if (f.scheduleChanged !== undefined && f.scheduleChanged !== null && typeof f.scheduleChanged !== 'boolean') return refuse('bad_input');
  if (f.scheduleChanged) return refuse('schedule_changed');
  if (!isFrequency(f.frequency)) return refuse('frequency_unknown');
  const freq = f.frequency;
  if (!Number.isSafeInteger(f.instalmentPaise) || f.instalmentPaise <= 0) return refuse('bad_input');
  if (f.startDate > today) return refuse('not_started');

  const term = f.payingTermYears;
  if (term !== null && term !== undefined && (!Number.isSafeInteger(term) || term < 1 || term > MAX_TERM_YEARS)) return refuse('bad_input');
  const perYear = 12 / MONTHS_APART[freq];
  /** Instalments in the paying term, or null when the page does not show the term. */
  const total = typeof term === 'number' ? term * perYear : null;
  /** Due dates a scan may look at: the term's, or a hundred years' when the term is not shown. */
  const bound = total ?? MAX_TERM_YEARS * perYear;

  /** Due dates on or before today, within the bound. */
  let dueByToday = 0;
  while (dueByToday < bound && dueDate(f.startDate, freq, dueByToday) <= today) dueByToday += 1;

  let shownCount = f.paidCount ?? null;
  if (shownCount !== null && (!Number.isSafeInteger(shownCount) || shownCount < 0)) return refuse('bad_input');
  // A shown total with no shown count is read as a count, so it gets the same allowance for a
  // premium in grace or paid early. A total that is not a whole number of premiums disagrees.
  const shownTotal = f.paidTotalPaise ?? null;
  if (shownTotal !== null && (!Number.isSafeInteger(shownTotal) || shownTotal < 0)) return refuse('bad_input');
  if (shownCount === null && shownTotal !== null) {
    if (shownTotal % f.instalmentPaise !== 0) return refuse('figures_disagree');
    shownCount = shownTotal / f.instalmentPaise;
  }

  let instalments: number;
  const next = f.nextDueDate ?? null;
  if (next === null && shownCount !== null) {
    // The page's own count, as long as the dates allow it.
    if (f.state === 'premiums_complete') {
      if (total !== null && shownCount !== total) return refuse('figures_disagree');
      if (shownCount < 1 || shownCount > dueByToday) return refuse('figures_disagree');
    } else {
      // The latest due date may still be unpaid in its grace period, and the next one may be paid early.
      const latestInGrace = dueByToday >= 1 && addDays(dueDate(f.startDate, freq, dueByToday - 1), GRACE_DAYS[freq]) >= today;
      const lo = dueByToday - (latestInGrace ? 1 : 0);
      const hi = dueByToday + 1;
      if (shownCount < Math.max(1, lo) || shownCount > hi) return refuse('figures_disagree');
      // Every premium of the term paid, yet the plan says more are due.
      if (total !== null && shownCount >= total) return refuse('figures_disagree');
    }
    instalments = shownCount;
  } else if (next !== null) {
    if (!parseIso(next)) return refuse('bad_input');
    // Premiums still to come, so the plan cannot also say they are all paid.
    if (f.state !== 'premiums_due') return refuse('figures_disagree');
    let k = 1;
    while (k < bound && dueDate(f.startDate, freq, k) < next) k += 1;
    if (k >= bound || dueDate(f.startDate, freq, k) !== next) return refuse('due_date_off_schedule');
    // A premium unpaid past its grace period: the plan is behind, whatever its state says.
    if (addDays(next, GRACE_DAYS[freq]) < today) return refuse('overdue');
    // One premium paid ahead of its due date is normal. More than one is not something the rule can tell from a mistake.
    if (k > dueByToday + 1) return refuse('figures_disagree');
    instalments = k;
  } else if (f.state === 'premiums_complete') {
    if (total === null) return refuse('term_unknown');
    // Every premium of the term paid, so the last one must have fallen due already.
    if (dueByToday < total) return refuse('figures_disagree');
    instalments = total;
  } else {
    if (total === null) return refuse('term_unknown');
    // Premiums still due, yet every due date of the term has passed: the page and the dates disagree.
    if (dueByToday >= total) return refuse('figures_disagree');
    instalments = dueByToday;
  }

  // With a next due date shown too, the two must agree.
  if (shownCount !== null && shownCount !== instalments) return refuse('figures_disagree');
  const valuePaise = instalments * f.instalmentPaise;
  if (!Number.isSafeInteger(valuePaise)) return refuse('bad_input');
  if (f.paidTotalPaise !== null && f.paidTotalPaise !== undefined) {
    if (!Number.isSafeInteger(f.paidTotalPaise) || f.paidTotalPaise < 0) return refuse('bad_input');
    if (f.paidTotalPaise !== valuePaise) return refuse('figures_disagree');
  }
  return { ok: true, instalments, valuePaise };
}

// ---- from a page's words to a holding -------------------------------------------------

/**
 * The value-free word a page's label maps to, or null for a label the map does not hold. Case,
 * spaces, dots, dashes and underscores are ignored, so "Half-Yearly" and "half yearly" match.
 * Each insurer's adapter keeps its own map, written from its capture: a word the map does not hold
 * refuses the plan, it is never guessed.
 */
export function readWord<T extends string>(map: Readonly<Record<string, T>>, label: string | null | undefined): T | null {
  if (typeof label !== 'string') return null;
  const key = label.toLowerCase().replace(/[\s._-]+/g, ' ').trim();
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
}

/** The ref of a policy: the last 4 digits of its number, and nothing else from the page. */
export function policyRef(last4: string): string | null {
  return /^[0-9]{4}$/.test(last4) ? `pol-${last4}` : null;
}

/**
 * One policy as a holding of kind endowment_policy: units are the premiums counted, the price is
 * one instalment (millionths of a rupee), the value is their product. A plan the rule refuses, or a
 * policy number with no 4 digits to end it, gives a NaN value, which the engine refuses, so the
 * whole read fails rather than save a guess. So does a maturity date that is shown but cannot be
 * read, or that falls on or before the day of the read, the start date, the last premium of the
 * term or the next due date.
 */
export function policyHolding(last4: string, facts: EndowmentFacts, today: string, maturityDate?: string | null): HoldingRead {
  const ref = policyRef(last4) ?? 'unreadable';
  const v = endowmentValue(facts, today);
  // No maturity date shown (null or undefined) is fine. One that is shown but cannot be read is
  // doubt, and so is '', which a reader's date parser returns for a date it could not read. So is
  // a plan the page still shows in force on or after its maturity date, or maturing before it
  // started, on or before its last premium, or on or before its next due date.
  const shown = maturityDate !== null && maturityDate !== undefined;
  const maturity = shown && parseIso(maturityDate) ? (maturityDate as string) : null;
  let badMaturity = shown && maturity === null;
  if (maturity !== null && v.ok) {
    if (maturity <= today || maturity <= facts.startDate) badMaturity = true;
    const term = facts.payingTermYears;
    if (isFrequency(facts.frequency) && typeof term === 'number' && maturity <= dueDate(facts.startDate, facts.frequency, term * (12 / MONTHS_APART[facts.frequency]) - 1)) badMaturity = true;
    if (facts.nextDueDate && maturity <= facts.nextDueDate) badMaturity = true;
  }
  if (!v.ok || ref === 'unreadable' || badMaturity) return { ref, kind: 'endowment_policy', label: kindLabel('endowment_policy'), valuePaise: NaN };
  const h: HoldingRead = {
    ref,
    kind: 'endowment_policy',
    label: kindLabel('endowment_policy'),
    valuePaise: v.valuePaise,
    units: v.instalments,
    priceMicros: facts.instalmentPaise * 10_000,
  };
  if (maturity !== null) h.maturityDate = maturity;
  return h;
}
