import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDayParam, resolveLinkDay } from '@/lib/app-links/link-date';
import { PUBLIC_APP_HOST, routeForLink } from '@/lib/app-links/route-link';

const HOST = `https://${PUBLIC_APP_HOST}`;

describe('parseDayParam', () => {
  it('accepts a real yyyy-MM-dd day', () => {
    expect(parseDayParam('2026-12-12')).toBe('2026-12-12');
    expect(parseDayParam('2024-02-29')).toBe('2024-02-29');
  });

  it.each([null, undefined, '', '2026', '2026-12', '2026-02-30', '2025-02-29', '2026-13-01', '2026-12-12T10:00', '+002026-12-12', ' 2026-12-12', '2026-1-1', '12-12-2026'])(
    'refuses %s',
    (raw) => {
      expect(parseDayParam(raw as string | null | undefined)).toBeNull();
    },
  );
});

describe('resolveLinkDay', () => {
  const valueDays = ['2026-12-01', '2026-12-12', '2026-12-05'];
  const today = '2026-12-20';

  it('opens the latest day when the link has no date', () => {
    expect(resolveLinkDay({ raw: null, valueDays, today })).toEqual({ day: '2026-12-12', notice: null, asked: null });
  });

  it('opens the asked day when it has values', () => {
    expect(resolveLinkDay({ raw: '2026-12-05', valueDays, today })).toEqual({ day: '2026-12-05', notice: null, asked: null });
  });

  it('falls back to the latest day for a date it cannot read', () => {
    expect(resolveLinkDay({ raw: '2026-02-30', valueDays, today })).toEqual({ day: '2026-12-12', notice: 'invalidDate', asked: null });
  });

  it('falls back to the latest day for a future date', () => {
    expect(resolveLinkDay({ raw: '2027-01-01', valueDays, today })).toEqual({ day: '2026-12-12', notice: 'futureDate', asked: '2027-01-01' });
  });

  it('opens the nearest day, the earlier one on a tie, for a day with no values', () => {
    expect(resolveLinkDay({ raw: '2026-12-10', valueDays, today })).toEqual({ day: '2026-12-12', notice: 'noValues', asked: '2026-12-10' });
    expect(resolveLinkDay({ raw: '2026-12-03', valueDays, today })).toEqual({ day: '2026-12-01', notice: 'noValues', asked: '2026-12-03' });
  });

  it('gives no day when there are no values at all', () => {
    expect(resolveLinkDay({ raw: '2026-12-10', valueDays: [], today })).toEqual({ day: null, notice: 'noValues', asked: '2026-12-10' });
    expect(resolveLinkDay({ raw: null, valueDays: [], today })).toEqual({ day: null, notice: null, asked: null });
  });

  it('ignores value days that are not real days', () => {
    expect(resolveLinkDay({ raw: null, valueDays: ['2026-12-01', 'junk', '2099-99-99'], today })).toEqual({ day: '2026-12-01', notice: null, asked: null });
  });
});

describe('routeForLink', () => {
  it('reads a day link and only its date', () => {
    expect(routeForLink(`${HOST}/day-wise?date=2026-12-12&amount=500#x`)).toEqual({ kind: 'day', raw: '2026-12-12' });
    expect(routeForLink(`${HOST}/day-wise/`)).toEqual({ kind: 'day', raw: null });
  });

  it('reads Home', () => {
    expect(routeForLink(`${HOST}/`)).toEqual({ kind: 'home' });
    expect(routeForLink(HOST)).toEqual({ kind: 'home' });
  });

  it('marks other paths of the site as unknown', () => {
    expect(routeForLink(`${HOST}/day-wise/../settings`)).toEqual({ kind: 'unknown' });
    expect(routeForLink(`${HOST}/settings/../day-wise?date=2026-12-12`)).toEqual({ kind: 'day', raw: '2026-12-12' });
    expect(routeForLink(`${HOST}/day-wise/%2e%2e/settings`)).toEqual({ kind: 'unknown' });
    expect(routeForLink(`${HOST}/settings/delete`)).toEqual({ kind: 'unknown' });
    expect(routeForLink(`${HOST}//evil.example/day-wise`)).toEqual({ kind: 'unknown' });
  });

  it.each([
    null,
    42,
    'not a url',
    `http://${PUBLIC_APP_HOST}/day-wise?date=2026-12-12`,
    `https://evil.example/day-wise?date=2026-12-12`,
    `https://${PUBLIC_APP_HOST}.evil.example/day-wise`,
    `https://${PUBLIC_APP_HOST}:8443/day-wise`,
    `https://user:pass@${PUBLIC_APP_HOST}/day-wise`,
    `javascript:alert(1)`,
    `${HOST}/day-wise?date=${'1'.repeat(5000)}`,
  ])('ignores %s', (url) => {
    expect(routeForLink(url)).toEqual({ kind: 'ignore' });
  });

  it('uses the same host as the Android app', () => {
    const java = readFileSync(join(process.cwd(), 'android/app/src/main/java/com/itsluminous/personalfinance/applinks/AppLink.java'), 'utf8');
    expect(java).toContain(`HOST = "${PUBLIC_APP_HOST}"`);
  });
});
