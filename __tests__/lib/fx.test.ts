/**
 * The dollar helpers and the ECB rate adapter. The network is blocked: every
 * test passes its own fetch that returns made-up rates.
 */
import fc from 'fast-check';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';
import { FX_ORIGIN, fetchUsdInrOnOrBefore } from '@/lib/fx/frankfurter';
import { centsToInput, formatRate, formatUsd, inputToCents, inputToRateMicros, rateToMicros, usdToPaise } from '@/lib/fx/usd';

blockNetwork();

// The adapter never asks for a day after the current UTC day, so the clock is fixed here.
const NOW = () => new Date('2026-06-01T12:00:00Z');

function reply(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe('dollar helpers', () => {
  it('reads typed dollars as whole cents', () => {
    expect(inputToCents('1,234.56')).toBe(123456);
    expect(inputToCents('$ 10')).toBe(1000);
    expect(inputToCents('0.5')).toBe(50);
    expect(inputToCents('')).toBeNull();
    expect(inputToCents('1.234')).toBeNull();
    expect(inputToCents('-5')).toBeNull();
    expect(inputToCents('1e3')).toBeNull();
    expect(inputToCents('99999999999999')).toBeNull();
  });

  it('reads a typed rate, and refuses a comma rather than dropping it', () => {
    expect(inputToRateMicros('92.31')).toBe(92310000);
    expect(inputToRateMicros(' ₹ 92.123456 ')).toBe(92123456);
    expect(inputToRateMicros('92,31')).toBeNull();
    expect(inputToRateMicros('1,092.31')).toBeNull();
    expect(inputToRateMicros('0.5')).toBeNull();
    expect(inputToRateMicros('10000.000001')).toBeNull();
    expect(inputToRateMicros('')).toBeNull();
  });

  it('formats dollars and rates', () => {
    expect(formatUsd(123456)).toBe('$1,234.56');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatRate(92430000)).toBe('₹92.43');
    expect(formatRate(92000000)).toBe('₹92.00');
    expect(formatRate(92123456)).toBe('₹92.123456');
    expect(centsToInput(123456)).toBe('1234.56');
    expect(centsToInput(null)).toBe('');
  });

  it('turns the rate number into exact micros', () => {
    expect(rateToMicros(92.43)).toBe(92430000);
    expect(rateToMicros(100.004)).toBe(100004000);
    expect(rateToMicros(92)).toBe(92000000);
    expect(rateToMicros(1.0000005)).toBe(1000001);
    expect(rateToMicros(1.0000004)).toBe(1000000);
    expect(rateToMicros(0)).toBeNull();
    expect(rateToMicros(-92.4)).toBeNull();
    expect(rateToMicros(Number.NaN)).toBeNull();
    expect(rateToMicros(1e-7)).toBeNull();
    expect(rateToMicros(1e21)).toBeNull();
  });

  it('works out rupees to the paisa, rounding half up', () => {
    // $1,234.56 at ₹92.43 is 11411038.08 paise, so ₹1,14,110.38.
    expect(usdToPaise(123456, 92430000)).toBe(11411038);
    // A cent at ₹92.45 is 92.45 paise, so 92. Two cents at ₹92.25 is exactly 184.5 paise, which rounds up.
    expect(usdToPaise(1, 92450000)).toBe(92);
    expect(usdToPaise(2, 92250000)).toBe(185);
    expect(usdToPaise(2, 92249999)).toBe(184);
    expect(usdToPaise(0, 92430000)).toBe(0);
    expect(usdToPaise(-1, 92430000)).toBeNull();
    expect(usdToPaise(999_999_999_999_999, 999_999_999_999)).toBeNull();
  });

  it('matches the database rule round(cents * micros / 1000000) for any amount', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000_000 }), fc.integer({ min: 1_000_000, max: 10_000_000_000 }), (c, m) => {
        const exact = (BigInt(c) * BigInt(m) * BigInt(2) + BigInt(1_000_000)) / BigInt(2_000_000);
        expect(usdToPaise(c, m)).toBe(Number(exact));
      }),
    );
  });
});

describe('fetchUsdInrOnOrBefore', () => {
  it('asks only for the date and the pair, with no credentials or referrer', async () => {
    const f = reply(200, { date: '2026-01-09', base: 'USD', quote: 'INR', rate: 81.5 });
    await fetchUsdInrOnOrBefore('2026-01-11', { fetch: f, now: NOW });
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${FX_ORIGIN}/v2/rate/USD/INR?providers=ECB&date=2026-01-11`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
    expect(Object.keys(init.headers)).toEqual(['Accept']);
  });

  it('returns the rate and the day the ECB published it', async () => {
    const r = await fetchUsdInrOnOrBefore('2026-01-11', {
      now: NOW,
      fetch: reply(200, { date: '2026-01-09', base: 'USD', quote: 'INR', rate: 81.5 }),
    });
    expect(r).toEqual({ kind: 'ok', rate: { rateMicros: 81500000, rateDate: '2026-01-09', source: 'ecb' } });
  });

  it('says there is no rate on a 404 or an empty list for a day before the rupee series', async () => {
    expect(await fetchUsdInrOnOrBefore('1998-06-01', { now: NOW, fetch: reply(404, { status: 404, message: 'not found' }) })).toEqual({ kind: 'none' });
    // The ECB series began in 1999, the rupee only on 13 Jan 2000.
    expect(await fetchUsdInrOnOrBefore('2000-01-12', { now: NOW, fetch: reply(404, { status: 404, message: 'not found' }) })).toEqual({ kind: 'none' });
    expect(await fetchUsdInrOnOrBefore('1998-06-01', { now: NOW, fetch: reply(200, []) })).toEqual({ kind: 'none' });
  });

  it('treats a 404 or an empty list for a later day as a fault that Try again can fix', async () => {
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { now: NOW, fetch: reply(404, { message: 'not found' }) })).toEqual({ kind: 'failed', reason: 'http' });
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { now: NOW, fetch: reply(200, []) })).toEqual({ kind: 'failed', reason: 'bad_response' });
  });

  it('asks for the UTC day when the local day is ahead of it', async () => {
    // 00:30 on 2 Jun in India is 19:00 on 1 Jun in UTC.
    const f = reply(200, { date: '2026-06-01', base: 'USD', quote: 'INR', rate: 83.2 });
    const r = await fetchUsdInrOnOrBefore('2026-06-02', { fetch: f, now: () => new Date('2026-06-01T19:00:00Z') });
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(`${FX_ORIGIN}/v2/rate/USD/INR?providers=ECB&date=2026-06-01`);
    expect(r).toEqual({ kind: 'ok', rate: { rateMicros: 83200000, rateDate: '2026-06-01', source: 'ecb' } });
  });

  it('stops when a fetch that ignored the signal answers after the limit', async () => {
    const late = vi.fn(
      () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, status: 200, json: () => new Promise(() => {}) }), 20)),
    ) as unknown as typeof fetch;
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { fetch: late, timeoutMs: 5, now: NOW })).toEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('stops at the time limit when the body never ends', async () => {
    const stalls = vi.fn(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) })) as unknown as typeof fetch;
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { fetch: stalls, timeoutMs: 5, now: NOW })).toEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('reports a failure, never a guessed rate, when the answer is wrong', async () => {
    const bad = [
      { date: '2026-01-12', base: 'USD', quote: 'INR', rate: 81.5 }, // after the day asked for
      { date: '2026-01-09', base: 'EUR', quote: 'INR', rate: 81.5 },
      { date: '2026-01-09', base: 'USD', quote: 'INR', rate: '81.5' },
      { date: '2026-01-09', base: 'USD', quote: 'INR', rate: 0 },
      { date: '2026-01-09', base: 'USD', quote: 'INR', rate: 0.5 },
      { date: '2026-01-09', base: 'USD', quote: 'INR', rate: 20000 },
      { date: '2026-02-30', base: 'USD', quote: 'INR', rate: 81.5 },
      [{ date: '2026-01-09', base: 'USD', quote: 'INR', rate: 81.5 }],
      null,
    ];
    for (const body of bad) {
      expect(await fetchUsdInrOnOrBefore('2026-01-11', { now: NOW, fetch: reply(200, body) })).toEqual({ kind: 'failed', reason: 'bad_response' });
    }
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { now: NOW, fetch: reply(200, 'not json') })).toEqual({ kind: 'failed', reason: 'bad_response' });
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { now: NOW, fetch: reply(500, { message: 'down' }) })).toEqual({ kind: 'failed', reason: 'http' });
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { now: NOW, fetch: reply(422, { message: 'bad' }) })).toEqual({ kind: 'failed', reason: 'http' });
  });

  it('reports offline and a timeout', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { fetch: offline, now: NOW })).toEqual({ kind: 'failed', reason: 'network' });
    const hangs = ((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;
    expect(await fetchUsdInrOnOrBefore('2026-01-11', { fetch: hangs, timeoutMs: 5, now: NOW })).toEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('refuses a day that is not a real date before any request', async () => {
    const f = reply(200, {});
    await expect(fetchUsdInrOnOrBefore('2026-13-01', { fetch: f, now: NOW })).rejects.toThrow(RangeError);
    await expect(fetchUsdInrOnOrBefore('2026-01-11&providers=X', { fetch: f, now: NOW })).rejects.toThrow(RangeError);
    expect(f).not.toHaveBeenCalled();
  });

  it('uses the blocked global fetch when none is passed, so tests can never reach the service', async () => {
    expect(await fetchUsdInrOnOrBefore('2026-01-11')).toEqual({ kind: 'failed', reason: 'network' });
  });
});
