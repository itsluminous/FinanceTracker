/** The device keeps a deleted capped login's cool-off per provider (R3-S1). Made-up values. */
import { describe, expect, it } from 'vitest';
import { capAfterSecurityPrompt } from '@/lib/refresh';
import { DELETED_CAP_KEY, holdCapOnDelete, startModeFor } from '../deleted-cap-hold';
import type { KeyValueStorage } from '../local-policy-store';

const DAY = 24 * 3600_000;
const NOW = Date.UTC(2026, 11, 20, 4, 0, 0);
const mem = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('deleted cap hold', () => {
  it('a capped login deleted in its cool-off: a new login of that bank starts at typing until the cool-off ends', () => {
    const st = mem();
    const cap = capAfterSecurityPrompt('aaaaaaaa-5555-4555-8555-000000000001', NOW - DAY);
    holdCapOnDelete('hdfc', cap, NOW, st);
    expect(startModeFor('hdfc', 'autofill', NOW, st)).toBe('user_types');
    expect(startModeFor('pnb', 'autofill', NOW, st)).toBe('autofill');
    expect(startModeFor('hdfc', 'autofill', cap.raiseBlockedUntil! + 1, st)).toBe('autofill');
  });

  it('an uncapped login, or one whose cool-off is over, holds nothing', () => {
    const st = mem();
    holdCapOnDelete('hdfc', null, NOW, st);
    const cap = capAfterSecurityPrompt('aaaaaaaa-5555-4555-8555-000000000002', NOW - 10 * DAY);
    holdCapOnDelete('hdfc', cap, NOW, st);
    expect(st.data.has(DELETED_CAP_KEY)).toBe(false);
    expect(startModeFor('hdfc', 'autofill', NOW, st)).toBe('autofill');
  });

  it('unreadable storage reads as no hold; no storage holds nothing', () => {
    const st = mem();
    st.setItem(DELETED_CAP_KEY, '{not json');
    expect(startModeFor('hdfc', 'autofill', NOW, st)).toBe('autofill');
    expect(startModeFor('hdfc', 'autofill', NOW, null)).toBe('autofill');
  });
});
