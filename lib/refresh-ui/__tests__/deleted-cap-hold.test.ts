/** The device keeps a deleted capped login's cool-off per user and provider (R3-S1, R4-S1, R4-S2, R4-S5). Made-up values. */
import { describe, expect, it } from 'vitest';
import { capAfterSecurityPrompt, COOL_OFF_MS, type LoginPolicy } from '@/lib/refresh';
import { applyCapHold, capHoldFor, DELETED_CAP_KEY, holdCapOnDelete, startModeFor } from '../deleted-cap-hold';
import { closedPolicy, type KeyValueStorage, type PolicyStore } from '../local-policy-store';

const DAY = 24 * 3600_000;
const NOW = Date.UTC(2026, 11, 20, 4, 0, 0);
const USER = 'aaaaaaaa-1111-4111-8111-000000000001';
const OTHER = 'aaaaaaaa-1111-4111-8111-000000000002';
const LOGIN = 'aaaaaaaa-5555-4555-8555-000000000001';
const mem = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('deleted cap hold', () => {
  it('a capped login deleted in its cool-off: a new login of that bank, for that user, starts at typing until it ends', () => {
    const st = mem();
    const cap = capAfterSecurityPrompt(LOGIN, NOW - DAY);
    expect(holdCapOnDelete(USER, 'hdfc', cap, NOW, st)).toBe(true);
    expect(startModeFor(USER, 'hdfc', 'autofill', NOW, st)).toBe('user_types');
    expect(capHoldFor(USER, 'hdfc', NOW, st)).toEqual({ until: cap.raiseBlockedUntil, promptAt: NOW - DAY });
    expect(startModeFor(USER, 'pnb', 'autofill', NOW, st)).toBe('autofill');
    expect(startModeFor(OTHER, 'hdfc', 'autofill', NOW, st)).toBe('autofill');
    expect(startModeFor(USER, 'hdfc', 'autofill', cap.raiseBlockedUntil! + 1, st)).toBe('autofill');
    // The record holds a provider id and two times only.
    expect([...st.data.values()].join('')).not.toMatch(/aaaaaaaa/);
  });

  it('an uncapped login, or one whose cool-off is over, holds nothing', () => {
    const st = mem();
    expect(holdCapOnDelete(USER, 'hdfc', null, NOW, st)).toBe(true);
    expect(holdCapOnDelete(USER, 'hdfc', capAfterSecurityPrompt(LOGIN, NOW - 10 * DAY), NOW, st)).toBe(true);
    expect(st.data.size).toBe(0);
    expect(startModeFor(USER, 'hdfc', 'autofill', NOW, st)).toBe('autofill');
  });

  it('a cap the store could not read (its closed view) is kept as a cap, with no prompt time', () => {
    const st = mem();
    expect(holdCapOnDelete(USER, 'hdfc', closedPolicy(LOGIN, NOW), NOW, st)).toBe(true);
    expect(capHoldFor(USER, 'hdfc', NOW, st)).toEqual({ until: NOW + COOL_OFF_MS, promptAt: null });
  });

  it('a cap with nowhere to keep it, or storage that refuses it, tells the caller not to delete', () => {
    const cap = capAfterSecurityPrompt(LOGIN, NOW - DAY);
    expect(holdCapOnDelete(USER, 'hdfc', cap, NOW, null)).toBe(false);
    const full: KeyValueStorage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(holdCapOnDelete(USER, 'hdfc', cap, NOW, full)).toBe(false);
  });

  it('a record the app cannot read holds every bank for one cool-off (fails closed), and a new delete replaces it', () => {
    for (const bad of ['{not json', '[]', '{"hdfc":5}', '{"hdfc":{"until":"soon","promptAt":null}}']) {
      const st = mem();
      st.setItem(`${DELETED_CAP_KEY}:${USER}`, bad);
      expect(startModeFor(USER, 'pnb', 'autofill', NOW, st)).toBe('user_types');
      expect(startModeFor(USER, 'pnb', 'autofill', NOW + COOL_OFF_MS + 1, st)).toBe('user_types');
      expect(holdCapOnDelete(USER, 'hdfc', capAfterSecurityPrompt(LOGIN, NOW - DAY), NOW, st)).toBe(true);
      expect(JSON.parse(st.data.get(`${DELETED_CAP_KEY}:${USER}`)!)).toHaveProperty('*');
    }
  });

  it('applyCapHold writes the hold onto the new login as a typing cap, and a refused write is not an error', async () => {
    const written: LoginPolicy[] = [];
    const store: PolicyStore = { getLoginPolicy: async () => null, setLoginPolicy: async (p) => void written.push(p) };
    await applyCapHold(store, LOGIN, { until: NOW + 6 * DAY, promptAt: NOW - DAY });
    expect(written).toEqual([{ loginId: LOGIN, modeCap: 'user_types', raiseBlockedUntil: NOW + 6 * DAY, lastSecurityPromptAt: NOW - DAY }]);
    await applyCapHold(store, LOGIN, null);
    expect(written).toHaveLength(1);
    const refusing: PolicyStore = { getLoginPolicy: async () => null, setLoginPolicy: async () => { throw new Error('offline'); } };
    await expect(applyCapHold(refusing, LOGIN, { until: NOW + DAY, promptAt: null })).resolves.toBeUndefined();
  });
});
