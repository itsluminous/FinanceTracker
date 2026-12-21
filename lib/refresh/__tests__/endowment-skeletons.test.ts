/**
 * The Tata AIA and ABSLI reader files: ABSLI before its pages are captured (planned, loaded
 * nowhere, refused if used), both insurers' word maps, and the shared policy helper run over each
 * insurer's made-up policies (__fixtures__/<insurer>/policies.synthetic.json) through those maps.
 */
import * as fs from 'fs';
import * as path from 'path';
import { ABSLI_ENTRY, ABSLI_FREQUENCY, ABSLI_STATUS, ABSLI_UNREADABLE } from '../adapters/aditya-birla-sun-life';
import { TATA_AIA_ENTRY, TATA_AIA_FREQUENCY, TATA_AIA_STATUS, TATA_AIA_UNREADABLE } from '../adapters/tata-aia';
import { ADAPTER_CODE } from '../adapters';
import { cleanHoldings } from '../engine';
import { PREMIUM_FREQUENCIES, POLICY_STATES, policyHolding, policyRef, readWord, type EndowmentFacts, type PolicyState, type PremiumFrequency } from '../endowment';
import { categoryById } from '@/lib/providers/registry';

interface Case {
  name: string;
  last4: string;
  frequency: string;
  status: string;
  startDate: string;
  instalmentPaise: number;
  payingTermYears: number | null;
  nextDueDate?: string;
  paidCount?: number;
  maturityDate?: string;
  expect: { ref: string; units: number; valuePaise: number } | null;
}

const INSURERS = [
  { dir: 'tata-aia', entry: TATA_AIA_ENTRY, unreadable: TATA_AIA_UNREADABLE, freq: TATA_AIA_FREQUENCY, status: TATA_AIA_STATUS },
  { dir: 'absli', entry: ABSLI_ENTRY, unreadable: ABSLI_UNREADABLE, freq: ABSLI_FREQUENCY, status: ABSLI_STATUS },
];

const load = (dir: string): { today: string; policies: Case[] } =>
  JSON.parse(fs.readFileSync(path.join(__dirname, '../__fixtures__', dir, 'policies.synthetic.json'), 'utf8'));

describe('the endowment reader files', () => {
  it('ABSLI stays planned with no origins, and no adapter runs it, until its reader is built', () => {
    expect(ABSLI_ENTRY.reader).toBe('planned');
    expect(ABSLI_ENTRY.origins).toEqual([]);
    expect(ABSLI_ENTRY.loginUrl).toBeNull();
    expect(ADAPTER_CODE[ABSLI_ENTRY.id]).toBeUndefined();
  });

  it.each(INSURERS)('$dir is typed (or, for Tata AIA, fully automatic), under endowment plans, with its login fields', ({ entry }) => {
    // Tata AIA runs every mode up to fully automatic; ABSLI has no reader yet.
    expect(entry.maxLoginMode).toBe(entry.id === 'tata_aia' ? 'auto' : 'user_types');
    expect(entry.categories).toEqual(['endowment']);
    expect(categoryById('endowment')?.covers).toEqual(['endowment_plans']);
    // Tata AIA's vault holds the login name and the date of birth. No OTP or password is ever stored for these insurers.
    expect(entry.secretFields.map((f) => f.field)).toEqual(entry.id === 'tata_aia' ? ['username', 'date_of_birth'] : ['username']);
  });

  it.each(INSURERS)('$dir gives a holding the engine refuses when a read is in doubt', ({ unreadable }) => {
    expect(() => cleanHoldings([unreadable], 'holdings')).toThrow(/layout_changed/);
  });

  it.each(INSURERS)('$dir maps words only to known frequencies and states', ({ freq, status }) => {
    for (const v of Object.values(freq)) expect(PREMIUM_FREQUENCIES).toContain(v);
    for (const v of Object.values(status)) expect(POLICY_STATES).toContain(v);
    // Nothing maps to premiums_complete before a capture shows the word for it.
    expect(Object.values(status)).not.toContain('premiums_complete');
  });

  it.each(INSURERS)('$dir keeps no real page in its fixtures, not even a scrubbed one', ({ dir }) => {
    const d = path.join(__dirname, '../__fixtures__', dir);
    expect(fs.existsSync(path.join(d, 'real'))).toBe(false);
    expect(fs.existsSync(path.join(d, 'real.json'))).toBe(false);
  });

  describe.each(INSURERS)('$dir made-up policies', ({ dir, freq, status }) => {
    const { today, policies } = load(dir);
    it.each(policies)('$name', (c) => {
      const facts: EndowmentFacts = {
        startDate: c.startDate,
        frequency: readWord<PremiumFrequency>(freq, c.frequency) ?? 'unknown',
        instalmentPaise: c.instalmentPaise,
        payingTermYears: c.payingTermYears,
        state: readWord<PolicyState>(status, c.status) ?? 'unknown',
        nextDueDate: c.nextDueDate ?? null,
        paidCount: c.paidCount ?? null,
      };
      const h = policyHolding(c.last4, facts, today, c.maturityDate);
      if (c.expect === null) {
        expect(Number.isNaN(h.valuePaise)).toBe(true);
        expect(() => cleanHoldings([h], 'holdings')).toThrow(/layout_changed/);
        return;
      }
      expect(h).toEqual({
        ref: c.expect.ref,
        kind: 'endowment_policy',
        label: 'Endowment policy',
        valuePaise: c.expect.valuePaise,
        units: c.expect.units,
        priceMicros: c.instalmentPaise * 10_000,
        ...(c.maturityDate ? { maturityDate: c.maturityDate } : {}),
      });
      expect(cleanHoldings([h], 'holdings')).toEqual([h]);
    });
  });
});

describe('readWord', () => {
  const map = { 'half yearly': 'half_yearly', monthly: 'monthly' } as const;
  it('ignores case, spaces, dots, dashes and underscores', () => {
    for (const w of ['Half-Yearly', 'half yearly', 'HALF_YEARLY', ' Half  Yearly ', 'half.yearly']) expect(readWord(map, w)).toBe('half_yearly');
  });
  it('refuses a word the map does not hold, and anything that is not text', () => {
    for (const w of ['Halfyearly', 'Single', '', 'constructor', 'toString', '__proto__']) expect(readWord(map, w)).toBeNull();
    expect(readWord(map, null)).toBeNull();
    expect(readWord(map, undefined)).toBeNull();
  });
});

describe('policyRef and policyHolding', () => {
  const facts: EndowmentFacts = { startDate: '2020-01-01', frequency: 'yearly', instalmentPaise: 10_000, payingTermYears: 5, state: 'premiums_due' };
  it('take exactly 4 digits as the ref', () => {
    expect(policyRef('0042')).toBe('pol-0042');
    for (const x of ['042', '00042', '00A2', '', '00-1']) expect(policyRef(x)).toBeNull();
  });
  it('fit the holdings schema ref and are kept apart from other kinds', () => {
    const h = policyHolding('0042', facts, '2022-06-01');
    expect(h).toMatchObject({ ref: 'pol-0042', units: 3, valuePaise: 30_000, priceMicros: 100_000_000 });
    expect(h.ref).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
  });
  it('refuse two policies with the same last 4 digits in one read', () => {
    const h = policyHolding('0042', facts, '2022-06-01');
    expect(() => cleanHoldings([h, { ...h }], 'holdings')).toThrow(/layout_changed/);
  });
  it('refuse a maturity date that is shown but cannot be read, and keep a real one', () => {
    // '' is what a reader's date parser gives for a date it could not read: doubt, not "none shown".
    for (const m of ['2031-02-30', '01/06/2031', 'soon', '']) expect(Number.isNaN(policyHolding('0042', facts, '2022-06-01', m).valuePaise)).toBe(true);
    for (const m of [null, undefined]) expect(policyHolding('0042', facts, '2022-06-01', m).maturityDate).toBeUndefined();
    expect(policyHolding('0042', facts, '2022-06-01', '2031-02-28').maturityDate).toBe('2031-02-28');
  });
  it('refuse a maturity on or before the last premium of the term or the next due date', () => {
    // Five yearly premiums from 2020: the last falls due on 1 January 2024.
    expect(Number.isNaN(policyHolding('0042', facts, '2022-06-01', '2024-01-01').valuePaise)).toBe(true);
    expect(policyHolding('0042', facts, '2022-06-01', '2024-01-02').valuePaise).toBe(30_000);
    expect(Number.isNaN(policyHolding('0042', { ...facts, payingTermYears: null, nextDueDate: '2023-01-01' }, '2022-06-01', '2023-01-01').valuePaise)).toBe(true);
  });
  it('refuse a monthly plan maturing on or before its last monthly premium', () => {
    // Twelve monthly premiums of 1 year from 2020-01-01: the last falls due on 1 December 2020.
    const monthly = { ...facts, frequency: 'monthly' as const, payingTermYears: 1, nextDueDate: null };
    expect(Number.isNaN(policyHolding('0042', monthly, '2020-06-15', '2020-12-01').valuePaise)).toBe(true);
    expect(policyHolding('0042', monthly, '2020-06-15', '2020-12-02').units).toBe(6);
  });
  it('refuse a plan shown in force on or after its maturity date, or maturing before it started', () => {
    expect(Number.isNaN(policyHolding('0042', facts, '2022-06-01', '2022-06-01').valuePaise)).toBe(true);
    expect(Number.isNaN(policyHolding('0042', facts, '2022-06-01', '2021-01-01').valuePaise)).toBe(true);
    expect(Number.isNaN(policyHolding('0042', facts, '2022-06-01', '2019-01-01').valuePaise)).toBe(true);
    expect(policyHolding('0042', facts, '2022-06-01', '2024-06-02').valuePaise).toBe(30_000);
  });
  it('refuse a plan before its start date', () => {
    expect(Number.isNaN(policyHolding('0042', facts, '2019-12-31').valuePaise)).toBe(true);
  });
});
