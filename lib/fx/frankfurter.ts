/**
 * The USD to INR rate from the European Central Bank (ECB), through
 * Frankfurter (https://frankfurter.dev). No key is needed.
 *
 * The request carries only a date and the currency pair: no cookie, no
 * credentials, no referrer, and nothing about an account or an amount. The
 * ECB publishes on working days only, so for a weekend or a holiday the
 * answer is the last rate published before it, and rateDate says which day
 * that was. A future date, or one before the ECB series began, has no rate.
 * The app asks for the day itself or the current UTC day, whichever is
 * earlier, because the local day in India starts 5.5 hours before the UTC one
 * and the service may treat that local day as the future.
 *
 * v2 with providers=ECB is used on purpose. v1 carries a deprecation header,
 * and v2 without a provider blends other central banks and can answer with a
 * date after the one asked for.
 */
import { MAX_BELIEVABLE_RATE_MICROS, MIN_BELIEVABLE_RATE_MICROS, rateToMicros } from './usd';

export const FX_ORIGIN = 'https://api.frankfurter.dev';

export interface UsdInrRate {
  /** Rupees for $1, times 1,000,000. */
  rateMicros: number;
  /** The day the ECB published this rate, YYYY-MM-DD. On or before the day asked for. */
  rateDate: string;
  source: 'ecb';
}

export type UsdInrResult =
  | { kind: 'ok'; rate: UsdInrRate }
  /** The service answered, and there is no rate for that day or any day before it. */
  | { kind: 'none' }
  /** Offline, timed out, or the service sent something unexpected. The rate is unknown. */
  | { kind: 'failed'; reason: 'network' | 'timeout' | 'http' | 'bad_response' };

export interface FxDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** The current time, for tests. */
  now?: () => Date;
}

/**
 * The first day the service has an ECB USD to INR rate. The ECB series began on 4 Jan 1999, but
 * the rupee only from 13 Jan 2000: on 19 Dec 2026 the service answered 404 for 12 Jan 2000 and
 * 43.523 for 13 Jan 2000. No day before it has a rate.
 */
export const FIRST_INR_DAY = '2000-01-13';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** The ECB USD to INR rate for `day`, or the last one published before it. */
export async function fetchUsdInrOnOrBefore(day: string, deps: FxDeps = {}): Promise<UsdInrResult> {
  if (!isRealDay(day)) throw new RangeError('day must be a real date as YYYY-MM-DD');
  const utcToday = (deps.now ?? (() => new Date()))().toISOString().slice(0, 10);
  const ask = day < utcToday ? day : utcToday;
  const doFetch = deps.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  // The time limit covers the whole answer, the body included, so a stalled body cannot hang.
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 8000);
  try {
    let response: Response;
    try {
      response = await doFetch(`${FX_ORIGIN}/v2/rate/USD/INR?providers=ECB&date=${ask}`, {
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
    } catch {
      return { kind: 'failed', reason: controller.signal.aborted ? 'timeout' : 'network' };
    }
    // Only a day before the rupee series has no rate. Any other 404 is a fault, so Try again stays.
    if (response.status === 404) return ask < FIRST_INR_DAY ? { kind: 'none' } : { kind: 'failed', reason: 'http' };
    if (!response.ok) return { kind: 'failed', reason: 'http' };
    // A fetch that ignored the signal can answer after the limit. The abort event has gone by then.
    if (controller.signal.aborted) return { kind: 'failed', reason: 'timeout' };
    let body: unknown;
    try {
      // A test fetch, or a WebView that does not tie the body to the signal, could read forever.
      const stopped = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }));
      body = await Promise.race([response.json(), stopped]);
    } catch {
      return { kind: 'failed', reason: controller.signal.aborted ? 'timeout' : 'bad_response' };
    }
    if (Array.isArray(body) && body.length === 0) return ask < FIRST_INR_DAY ? { kind: 'none' } : { kind: 'failed', reason: 'bad_response' };
    return parseRate(body, ask);
  } finally {
    clearTimeout(timer);
  }
}

function parseRate(body: unknown, day: string): UsdInrResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { kind: 'failed', reason: 'bad_response' };
  const b = body as Record<string, unknown>;
  if (b.base !== 'USD' || b.quote !== 'INR') return { kind: 'failed', reason: 'bad_response' };
  if (typeof b.date !== 'string' || !isRealDay(b.date) || b.date > day) return { kind: 'failed', reason: 'bad_response' };
  const micros = typeof b.rate === 'number' ? rateToMicros(b.rate) : null;
  // A USD to INR rate outside ₹1 to ₹10,000 is not believable, so it is treated as a bad answer.
  if (micros === null || micros < MIN_BELIEVABLE_RATE_MICROS || micros > MAX_BELIEVABLE_RATE_MICROS) return { kind: 'failed', reason: 'bad_response' };
  return { kind: 'ok', rate: { rateMicros: micros, rateDate: b.date, source: 'ecb' } };
}
