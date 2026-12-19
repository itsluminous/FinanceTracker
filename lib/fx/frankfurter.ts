/**
 * The USD to INR rate from the European Central Bank (ECB), through
 * Frankfurter (https://frankfurter.dev). No key is needed.
 *
 * The request carries only a date and the currency pair: no cookie, no
 * credentials, no referrer, and nothing about an account or an amount. The
 * ECB publishes on working days only, so for a weekend or a holiday the
 * answer is the last rate published before it, and rateDate says which day
 * that was. A future date, or one before the ECB series began, has no rate.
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
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** The ECB USD to INR rate for `day`, or the last one published before it. */
export async function fetchUsdInrOnOrBefore(day: string, deps: FxDeps = {}): Promise<UsdInrResult> {
  if (!isRealDay(day)) throw new RangeError('day must be a real date as YYYY-MM-DD');
  const doFetch = deps.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 8000);
  let response: Response;
  try {
    response = await doFetch(`${FX_ORIGIN}/v2/rate/USD/INR?providers=ECB&date=${day}`, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch {
    return { kind: 'failed', reason: controller.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 404) return { kind: 'none' };
  if (!response.ok) return { kind: 'failed', reason: 'http' };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: 'failed', reason: 'bad_response' };
  }
  if (Array.isArray(body) && body.length === 0) return { kind: 'none' };
  return parseRate(body, day);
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
