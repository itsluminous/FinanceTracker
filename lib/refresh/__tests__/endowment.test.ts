/**
 * The endowment value rule (lib/refresh/endowment.ts): premiums paid so far. Every date and amount
 * here is made up. The premium is 1,111.11 rupees (111111 paise) so a total reads as a plain
 * multiple of it.
 */
import fc from 'fast-check';
import { addMonthsClamped, dueDate, endowmentValue, PREMIUM_FREQUENCIES, type EndowmentFacts, type PremiumFrequency } from '../endowment';

const P = 111_111;

const plan = (over: Partial<EndowmentFacts> = {}): EndowmentFacts => ({
  startDate: '2031-03-15',
  frequency: 'yearly',
  instalmentPaise: P,
  payingTermYears: 10,
  state: 'premiums_due',
  ...over,
});

const count = (f: EndowmentFacts, today: string) => {
  const r = endowmentValue(f, today);
  return r.ok ? r.instalments : r.reason;
};

describe('due dates', () => {
  it('fall on the same day of the month, counted from the start', () => {
    expect(addMonthsClamped('2031-03-15', 0)).toBe('2031-03-15');
    expect(addMonthsClamped('2031-03-15', 12)).toBe('2032-03-15');
    expect(addMonthsClamped('2031-11-15', 3)).toBe('2032-02-15');
  });

  it('fall on the last day of a shorter month, and go back to the 31st after it', () => {
    expect(addMonthsClamped('2033-01-31', 1)).toBe('2033-02-28');
    expect(addMonthsClamped('2032-01-31', 1)).toBe('2032-02-29');
    expect(addMonthsClamped('2033-01-31', 2)).toBe('2033-03-31');
    expect(addMonthsClamped('2033-01-31', 3)).toBe('2033-04-30');
    expect(addMonthsClamped('2033-08-31', 6)).toBe('2034-02-28');
    expect(addMonthsClamped('2033-05-30', 9)).toBe('2034-02-28');
  });

  it('fall on 28 February for a plan that starts on 29 February, and on the 29th in leap years', () => {
    expect(dueDate('2032-02-29', 'yearly', 1)).toBe('2033-02-28');
    expect(dueDate('2032-02-29', 'yearly', 3)).toBe('2035-02-28');
    expect(dueDate('2032-02-29', 'yearly', 4)).toBe('2036-02-29');
    expect(dueDate('2032-02-29', 'half_yearly', 1)).toBe('2032-08-29');
    expect(dueDate('2032-02-29', 'quarterly', 4)).toBe('2033-02-28');
  });

  it('refuse a date that is not on the calendar', () => {
    expect(() => addMonthsClamped('2033-02-29', 1)).toThrow();
    expect(() => addMonthsClamped('2033-13-01', 1)).toThrow();
    expect(() => addMonthsClamped('2033-03-15', -1)).toThrow();
  });
});

describe('premiums paid by the dates', () => {
  it('counts a yearly plan, and a due date that is today', () => {
    expect(count(plan(), '2031-03-15')).toBe(1);
    expect(count(plan(), '2034-03-14')).toBe(3);
    expect(count(plan(), '2034-03-15')).toBe(4);
    expect(endowmentValue(plan(), '2034-03-15')).toEqual({ ok: true, instalments: 4, valuePaise: 4 * P });
  });

  it('counts each frequency', () => {
    const today = '2032-03-14';
    expect(count(plan({ frequency: 'yearly' }), today)).toBe(1);
    expect(count(plan({ frequency: 'half_yearly' }), today)).toBe(2);
    expect(count(plan({ frequency: 'quarterly' }), today)).toBe(4);
    expect(count(plan({ frequency: 'monthly' }), today)).toBe(12);
    expect(count(plan({ frequency: 'monthly' }), '2032-03-15')).toBe(13);
  });

  it('counts a monthly plan that starts on the 31st through the short months', () => {
    const f = plan({ startDate: '2033-01-31', frequency: 'monthly' });
    expect(count(f, '2033-02-27')).toBe(1);
    expect(count(f, '2033-02-28')).toBe(2);
    expect(count(f, '2033-03-30')).toBe(2);
    expect(count(f, '2033-03-31')).toBe(3);
    expect(count(f, '2033-04-30')).toBe(4);
  });

  it('counts a plan that starts on 29 February', () => {
    const f = plan({ startDate: '2032-02-29' });
    expect(count(f, '2033-02-27')).toBe(1);
    expect(count(f, '2033-02-28')).toBe(2);
    expect(count(f, '2036-02-28')).toBe(4);
    expect(count(f, '2036-02-29')).toBe(5);
  });

  it('stops at the end of the paying term: the plan must then say its premiums are complete', () => {
    const f = plan({ payingTermYears: 5 });
    expect(count(f, '2035-03-14')).toBe(4);
    // All five due dates have come but the page still says premiums are due: refused.
    expect(count(f, '2035-03-15')).toBe('figures_disagree');
    expect(count(f, '2036-03-15')).toBe('figures_disagree');
    expect(count({ ...f, state: 'premiums_complete' }, '2035-03-15')).toBe(5);
    expect(count({ ...f, state: 'premiums_complete' }, '2036-03-15')).toBe(5);
    expect(count({ ...f, state: 'premiums_complete' }, '2050-01-01')).toBe(5);
  });

  it('refuses a plan that says its premiums are complete before its last due date', () => {
    expect(count(plan({ payingTermYears: 5, state: 'premiums_complete' }), '2035-03-14')).toBe('figures_disagree');
  });

  it('counts the last instalment of the term on its due date', () => {
    const f = plan({ payingTermYears: 2, frequency: 'half_yearly' });
    expect(count(f, '2032-09-14')).toBe(3);
    expect(count(f, '2032-09-15')).toBe('figures_disagree');
    expect(count({ ...f, state: 'premiums_complete' }, '2032-09-15')).toBe(4);
  });
});

describe('the page\'s next due date', () => {
  it('counts the due dates before it', () => {
    expect(count(plan({ nextDueDate: '2035-03-15' }), '2034-12-01')).toBe(4);
  });

  it('counts a premium paid ahead of its due date', () => {
    // Due 2034-03-15 has not come yet, but the page already shows the one after it.
    expect(count(plan({ nextDueDate: '2035-03-15' }), '2034-03-01')).toBe(4);
    expect(count(plan(), '2034-03-01')).toBe(3);
  });

  it('refuses more than one premium paid ahead', () => {
    expect(count(plan({ nextDueDate: '2036-03-15' }), '2034-03-01')).toBe('figures_disagree');
  });

  it('leaves out a premium still unpaid in its grace period', () => {
    expect(count(plan({ nextDueDate: '2034-03-15' }), '2034-04-14')).toBe(3);
    expect(count(plan(), '2034-04-14')).toBe(4);
  });

  it('refuses a premium unpaid past its grace period: 30 days, or 15 for monthly', () => {
    expect(count(plan({ nextDueDate: '2034-03-15' }), '2034-04-15')).toBe('overdue');
    const m = plan({ frequency: 'monthly', nextDueDate: '2034-03-15' });
    expect(count(m, '2034-03-30')).toBe(36);
    expect(count(m, '2034-03-31')).toBe('overdue');
  });

  it('refuses a date that is not one of the plan\'s due dates', () => {
    expect(count(plan({ nextDueDate: '2035-03-16' }), '2034-12-01')).toBe('due_date_off_schedule');
    expect(count(plan({ nextDueDate: '2031-03-15' }), '2031-04-01')).toBe('due_date_off_schedule');
    expect(count(plan({ nextDueDate: '2035-02-30' }), '2034-12-01')).toBe('bad_input');
  });

  it('refuses a date past the paying term', () => {
    expect(count(plan({ payingTermYears: 5, nextDueDate: '2036-03-15' }), '2035-06-01')).toBe('due_date_off_schedule');
  });

  it('is enough without the paying term', () => {
    expect(count(plan({ payingTermYears: null, nextDueDate: '2035-03-15' }), '2034-12-01')).toBe(4);
    expect(count(plan({ payingTermYears: null }), '2034-12-01')).toBe('term_unknown');
  });

  it('refuses a plan that shows a next due date and also says its premiums are complete', () => {
    expect(count(plan({ state: 'premiums_complete', nextDueDate: '2035-03-15' }), '2034-12-01')).toBe('figures_disagree');
  });
});

describe('the page\'s own count and total', () => {
  it('uses the shown count when the dates allow it', () => {
    expect(count(plan({ paidCount: 4 }), '2034-12-01')).toBe(4);
    // Paid ahead of the due date, or still in the grace period.
    expect(count(plan({ paidCount: 4 }), '2034-03-01')).toBe(4);
    expect(count(plan({ paidCount: 3 }), '2034-04-14')).toBe(3);
  });

  it('refuses a shown count the dates do not allow', () => {
    expect(count(plan({ paidCount: 2 }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ paidCount: 6 }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ paidCount: 3 }), '2034-04-15')).toBe('figures_disagree');
    expect(count(plan({ paidCount: 0 }), '2031-03-20')).toBe('figures_disagree');
    expect(count(plan({ paidCount: 10 }), '2040-03-16')).toBe('figures_disagree');
    expect(count(plan({ paidCount: 3.5 }), '2034-12-01')).toBe('bad_input');
  });

  it('takes a shown count for a plan with all premiums paid, and checks it against the term', () => {
    expect(count(plan({ state: 'premiums_complete', payingTermYears: 5, paidCount: 5 }), '2040-01-01')).toBe(5);
    expect(count(plan({ state: 'premiums_complete', payingTermYears: 5, paidCount: 4 }), '2040-01-01')).toBe('figures_disagree');
    expect(count(plan({ state: 'premiums_complete', payingTermYears: null, paidCount: 5 }), '2040-01-01')).toBe(5);
    expect(count(plan({ state: 'premiums_complete', payingTermYears: null, paidCount: 5 }), '2034-12-01')).toBe('figures_disagree');
  });

  it('needs the shown count and the next due date to agree', () => {
    expect(count(plan({ paidCount: 4, nextDueDate: '2035-03-15' }), '2034-12-01')).toBe(4);
    expect(count(plan({ paidCount: 3, nextDueDate: '2035-03-15' }), '2034-12-01')).toBe('figures_disagree');
  });

  it('needs a shown total to equal the count times the premium', () => {
    expect(endowmentValue(plan({ paidTotalPaise: 4 * P }), '2034-12-01')).toEqual({ ok: true, instalments: 4, valuePaise: 4 * P });
    expect(count(plan({ paidTotalPaise: 4 * P + 1 }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ paidTotalPaise: -1 }), '2034-12-01')).toBe('bad_input');
  });
});

describe('plans the rule refuses', () => {
  it.each(['lapsed', 'paid_up', 'surrendered', 'matured', 'unknown'] as const)('a %s plan', (state) => {
    expect(count(plan({ state }), '2034-12-01')).toBe('not_in_force');
    expect(count(plan({ state, nextDueDate: '2035-03-15' }), '2034-12-01')).toBe('not_in_force');
  });

  it.each(['single', 'Yearly', 'annual', '', 'monthly '])('an unknown frequency %j', (frequency) => {
    expect(count(plan({ frequency }), '2034-12-01')).toBe('frequency_unknown');
  });

  it('a plan that has not started', () => {
    expect(count(plan(), '2031-03-14')).toBe('not_started');
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2])('a premium of %s', (instalmentPaise) => {
    expect(count(plan({ instalmentPaise }), '2034-12-01')).toBe('bad_input');
  });

  it.each([0, 101, 2.5, -3])('a paying term of %s', (payingTermYears) => {
    expect(count(plan({ payingTermYears }), '2034-12-01')).toBe('bad_input');
  });

  it.each(['2034-02-30', '01-12-2034', '2034-1-1', '', 'today'])('a day of %j', (today) => {
    expect(count(plan(), today)).toBe('bad_input');
    expect(count(plan({ startDate: today }), '2034-12-01')).toBe('bad_input');
  });

  it('a state it does not know', () => {
    expect(count(plan({ state: 'active' as unknown as EndowmentFacts['state'] }), '2034-12-01')).toBe('bad_input');
  });

  it('a total too large to hold', () => {
    expect(count(plan({ instalmentPaise: Math.floor(Number.MAX_SAFE_INTEGER / 2) }), '2034-12-01')).toBe('bad_input');
  });
});

describe('properties', () => {
  const freq = fc.constantFrom<PremiumFrequency>(...PREMIUM_FREQUENCIES);
  const day = fc.date({ min: new Date(Date.UTC(2030, 0, 1)), max: new Date(Date.UTC(2070, 11, 31)), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10));

  it('never counts past the term, never goes down as days pass, and changes only on a due date', () => {
    fc.assert(
      fc.property(day, freq, fc.integer({ min: 1, max: 30 }), fc.integer({ min: 0, max: 15000 }), (start, f, term, offset) => {
        const facts = plan({ startDate: start, frequency: f, payingTermYears: term });
        const t0 = new Date(`${start}T00:00:00Z`);
        const at = (n: number) => new Date(t0.getTime() + n * 86_400_000).toISOString().slice(0, 10);
        const a = endowmentValue(facts, at(offset));
        const b = endowmentValue(facts, at(offset + 1));
        const perYear = { yearly: 1, half_yearly: 2, quarterly: 4, monthly: 12 }[f];
        if (a.ok) {
          expect(a.instalments).toBeGreaterThanOrEqual(1);
          expect(a.instalments).toBeLessThan(term * perYear);
          expect(a.valuePaise).toBe(a.instalments * P);
          // The first due date after today is the one the count stops at.
          expect(dueDate(start, f, a.instalments - 1) <= at(offset)).toBe(true);
          expect(dueDate(start, f, a.instalments) > at(offset)).toBe(true);
          if (b.ok) {
            expect(b.instalments - a.instalments).toBe(dueDate(start, f, a.instalments) === at(offset + 1) ? 1 : 0);
          }
        }
        // A page that shows the same next due date as the dates give agrees with them.
        if (a.ok) {
          const withNext = endowmentValue({ ...facts, nextDueDate: dueDate(start, f, a.instalments) }, at(offset));
          expect(withNext).toEqual(a);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe('more refusals and boundaries', () => {
  it('refuses a plan whose page shows a frequency or premium change', () => {
    expect(count(plan({ scheduleChanged: true }), '2034-12-01')).toBe('schedule_changed');
    expect(count(plan({ scheduleChanged: false }), '2034-12-01')).toBe(4);
    expect(count(plan({ scheduleChanged: 'yes' as unknown as boolean }), '2034-12-01')).toBe('bad_input');
  });

  it('refuses a next due date that is empty or not text', () => {
    expect(count(plan({ nextDueDate: '' }), '2034-12-01')).toBe('bad_input');
    expect(count(plan({ nextDueDate: 20350315 as unknown as string }), '2034-12-01')).toBe('bad_input');
  });

  it('accepts a monthly count one short only on the last of the 15 grace days', () => {
    const m = plan({ frequency: 'monthly' });
    // Due on the 15th of March to June. The June premium may be unpaid until 30 June.
    expect(count({ ...m, paidCount: 3 }, '2031-06-30')).toBe(3);
    expect(count({ ...m, paidCount: 3 }, '2031-07-01')).toBe('figures_disagree');
    expect(count({ ...m, paidCount: 4 }, '2031-07-01')).toBe(4);
  });
});

describe('a shown total and the schedule flag', () => {
  it('reads a shown total with no shown count as a count, with the same allowances', () => {
    // As plan({ paidCount: 3 }) on the same day: the fourth premium is still in grace.
    expect(count(plan({ paidTotalPaise: 3 * P }), '2034-04-14')).toBe(3);
    // Paid one ahead of its due date.
    expect(count(plan({ paidTotalPaise: 4 * P }), '2034-03-01')).toBe(4);
    expect(count(plan({ paidTotalPaise: 2 * P }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ paidTotalPaise: 3 * P + 1 }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ paidTotalPaise: -1 }), '2034-12-01')).toBe('bad_input');
  });

  it('checks a shown total against a next due date, a full term and a shown count', () => {
    expect(count(plan({ paidTotalPaise: 4 * P, nextDueDate: '2035-03-15' }), '2034-12-01')).toBe(4);
    expect(count(plan({ paidTotalPaise: 3 * P, nextDueDate: '2035-03-15' }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ state: 'premiums_complete', payingTermYears: 5, paidTotalPaise: 5 * P }), '2040-01-01')).toBe(5);
    expect(count(plan({ state: 'premiums_complete', payingTermYears: 5, paidTotalPaise: 4 * P }), '2040-01-01')).toBe('figures_disagree');
    expect(count(plan({ paidCount: 4, paidTotalPaise: 4 * P }), '2034-12-01')).toBe(4);
    expect(count(plan({ paidCount: 4, paidTotalPaise: 3 * P }), '2034-12-01')).toBe('figures_disagree');
    expect(count(plan({ paidTotalPaise: 0 }), '2034-12-01')).toBe('figures_disagree');
  });

  it('takes a null schedule flag as no change', () => {
    expect(count(plan({ scheduleChanged: null }), '2034-12-01')).toBe(4);
  });
});
