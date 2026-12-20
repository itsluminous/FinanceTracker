/** The device keeps a deleted capped login's cool-off per user and provider (R3-S1, R4-S1, R5-C1..C3, R5-S2, R5-S6). Made-up values. */
import { describe, expect, it } from 'vitest';
import { capAfterSecurityPrompt, COOL_OFF_MS } from '@/lib/refresh';
import { capHoldFor, DELETED_CAP_KEY, holdCapOnDelete } from '../deleted-cap-hold';
import { closedPolicy, type KeyValueStorage } from '../local-policy-store';

const DAY = 24 * 3600_000;
const NOW = Date.UTC(2026, 11, 20, 4, 0, 0);
const USER = 'aaaaaaaa-1111-4111-8111-000000000001';
const OTHER = 'aaaaaaaa-1111-4111-8111-000000000002';
const LOGIN = 'aaaaaaaa-5555-4555-8555-000000000001';
const KEY = `${DELETED_CAP_KEY}:${USER}`;
const mem = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('deleted cap hold', () => {
  it('a capped login deleted in its cool-off: a new login of that bank, for that user, is held until the cool-off ends', () => {
    const st = mem();
    const cap = capAfterSecurityPrompt(LOGIN, NOW - DAY);
    expect(holdCapOnDelete(USER, 'hdfc', cap, NOW, st)).toBe('kept');
    expect(capHoldFor(USER, 'hdfc', NOW, st)).toEqual({ until: cap.raiseBlockedUntil, promptAt: NOW - DAY });
    expect(capHoldFor(USER, 'pnb', NOW, st)).toBeNull();
    expect(capHoldFor(OTHER, 'hdfc', NOW, st)).toBeNull();
    expect(capHoldFor(USER, 'hdfc', cap.raiseBlockedUntil! + 1, st)).toBeNull();
    // The record holds a provider id and two times only.
    expect([...st.data.values()].join('')).not.toMatch(/aaaaaaaa/);
  });

  it('an uncapped login, or one whose cool-off is over, holds nothing', () => {
    const st = mem();
    expect(holdCapOnDelete(USER, 'hdfc', null, NOW, st)).toBe('nothing_to_keep');
    expect(holdCapOnDelete(USER, 'hdfc', capAfterSecurityPrompt(LOGIN, NOW - 10 * DAY), NOW, st)).toBe('nothing_to_keep');
    expect(st.data.size).toBe(0);
  });

  it('a cap that could not be checked is not kept, so a failed read leaves no hold behind (R5-C1)', () => {
    const st = mem();
    expect(holdCapOnDelete(USER, 'hdfc', 'unchecked', NOW, st)).toBe('unchecked');
    // A cap with no prompt on record is not one a security prompt set: nothing to keep.
    expect(holdCapOnDelete(USER, 'hdfc', closedPolicy(LOGIN, NOW), NOW, st)).toBe('nothing_to_keep');
    expect(st.data.size).toBe(0);
  });

  it('with no storage nothing can be kept, and a delete is never blocked for it (R5-C4); storage that refuses a real cap is (R4-S2)', () => {
    const cap = capAfterSecurityPrompt(LOGIN, NOW - DAY);
    expect(holdCapOnDelete(USER, 'hdfc', cap, NOW, null)).toBe('nothing_to_keep');
    expect(holdCapOnDelete(USER, 'hdfc', 'unchecked', NOW, null)).toBe('nothing_to_keep');
    const full: KeyValueStorage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(holdCapOnDelete(USER, 'hdfc', cap, NOW, full)).toBe('not_kept');
  });

  it('a record the app cannot read holds every bank for one cool-off, then ends (R5-C3, R5-S6)', () => {
    for (const bad of ['{not json', '[]', '{"hdfc":5}', '{"hdfc":{"until":"soon","promptAt":null}}', '{"hdfc":{"until":-1,"promptAt":0}}', `{"hdfc":{"until":${NOW + 60 * DAY},"promptAt":0}}`]) {
      const st = mem();
      st.setItem(KEY, bad);
      expect(capHoldFor(USER, 'pnb', NOW, st), bad).toEqual({ until: NOW + COOL_OFF_MS, promptAt: null });
      // Written back once, so a later read does not push the end out.
      expect(capHoldFor(USER, 'pnb', NOW + COOL_OFF_MS - 1, st), bad).not.toBeNull();
      expect(capHoldFor(USER, 'pnb', NOW + COOL_OFF_MS + 1, st), bad).toBeNull();
    }
  });

  it('storage that throws on read, or no storage, reads as held, so a new login starts at typing (R5-S2)', () => {
    const throwing: KeyValueStorage = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => undefined };
    expect(capHoldFor(USER, 'hdfc', NOW, throwing)).toEqual({ until: NOW + COOL_OFF_MS, promptAt: null });
    expect(capHoldFor(USER, 'hdfc', NOW, null)).toEqual({ until: NOW + COOL_OFF_MS, promptAt: null });
  });
});
