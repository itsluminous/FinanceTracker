import { beforeEach, describe, expect, it } from 'vitest';
import { pathForRoute, rememberLinkTarget, takeLinkTarget, UNREADABLE_DATE } from '@/lib/app-links/link-target';

const KEY = 'pf-link-target';
const NOW = 1_800_000_000_000;

beforeEach(() => {
  window.sessionStorage.clear();
});

describe('rememberLinkTarget and takeLinkTarget', () => {
  it('brings back a day link once', () => {
    rememberLinkTarget('/day-wise', '?date=2026-12-12&amount=500', window.sessionStorage, NOW);
    expect(window.sessionStorage.getItem(KEY)).not.toContain('amount');
    expect(takeLinkTarget(window.sessionStorage, NOW + 1000)).toBe('/day-wise?date=2026-12-12');
    expect(takeLinkTarget(window.sessionStorage, NOW + 1000)).toBeNull();
  });

  it('keeps a day link with no date', () => {
    rememberLinkTarget('/day-wise/', '', window.sessionStorage, NOW);
    expect(takeLinkTarget(window.sessionStorage, NOW)).toBe('/day-wise');
  });

  it('keeps only a marker for a date it cannot read', () => {
    rememberLinkTarget('/day-wise', '?date=<script>', window.sessionStorage, NOW);
    expect(window.sessionStorage.getItem(KEY)).not.toContain('script');
    expect(takeLinkTarget(window.sessionStorage, NOW)).toBe(`/day-wise?date=${UNREADABLE_DATE}`);
  });

  it('forgets other pages and clears an older entry', () => {
    rememberLinkTarget('/day-wise', '?date=2026-12-12', window.sessionStorage, NOW);
    rememberLinkTarget('/settings', '', window.sessionStorage, NOW);
    expect(takeLinkTarget(window.sessionStorage, NOW)).toBeNull();
  });

  it('drops an entry older than 30 minutes or from the future', () => {
    rememberLinkTarget('/day-wise', '?date=2026-12-12', window.sessionStorage, NOW);
    expect(takeLinkTarget(window.sessionStorage, NOW + 31 * 60 * 1000)).toBeNull();
    rememberLinkTarget('/day-wise', '?date=2026-12-12', window.sessionStorage, NOW);
    expect(takeLinkTarget(window.sessionStorage, NOW - 1)).toBeNull();
  });

  it.each([
    'not json',
    JSON.stringify({ kind: 'day', date: '//evil.example', at: NOW }),
    JSON.stringify({ kind: 'day', date: '2026-02-30', at: NOW }),
    JSON.stringify({ kind: 'settings', at: NOW }),
    JSON.stringify({ kind: 'day', date: '2026-12-12' }),
    JSON.stringify(null),
    'x'.repeat(500),
  ])('refuses a stored value it did not write: %s', (value) => {
    window.sessionStorage.setItem(KEY, value);
    expect(takeLinkTarget(window.sessionStorage, NOW)).toBeNull();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('does nothing without storage', () => {
    expect(() => rememberLinkTarget('/day-wise', '?date=2026-12-12', null, NOW)).not.toThrow();
    expect(takeLinkTarget(null, NOW)).toBeNull();
  });
});

describe('pathForRoute', () => {
  it('builds paths only from checked parts', () => {
    expect(pathForRoute({ kind: 'day', raw: '2026-12-12' })).toBe('/day-wise?date=2026-12-12');
    expect(pathForRoute({ kind: 'day', raw: '../x' })).toBe(`/day-wise?date=${UNREADABLE_DATE}`);
    expect(pathForRoute({ kind: 'home' })).toBeNull();
    expect(pathForRoute({ kind: 'ignore' })).toBeNull();
  });
});
