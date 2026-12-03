import { ExchangeRate } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';

/**
 * Exchange rates from Frankfurter (https://frankfurter.dev): free, no API key, data from
 * central banks, includes BAM and RSD. Responses are cached in MongoDB.
 */
export type RateSource = 'same' | 'frankfurter' | 'peg' | 'manual';
export type RateResult = { rate: number; rate_date: string; source: RateSource };
export type RateProvider = (from: string, to: string, date: string | null) => Promise<{ rate: number; date: string }>;

const FRANKFURTER = 'https://api.frankfurter.dev/v2/rate';
// The convertible mark is pegged to the euro, so this pair works even when the rate API is down.
const EUR_BAM = 1.95583;

const frankfurter: RateProvider = async (from, to, date) => {
  const url = `${FRANKFURTER}/${from}/${to}${date ? `?date=${date}` : ''}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
  if (response.status === 422) throw new ApiError(400, `Unknown currency: ${from} or ${to}.`);
  if (!response.ok) throw new Error(`Frankfurter answered ${response.status}`);
  const body = (await response.json()) as { rate?: unknown; date?: unknown };
  if (typeof body.rate !== 'number' || !(body.rate > 0) || typeof body.date !== 'string') throw new Error('Unexpected rate response');
  return { rate: body.rate, date: body.date };
};

let provider: RateProvider = frankfurter;
/** Tests replace the network call with fixed rates. */
export function setRateProvider(next: RateProvider | null) {
  provider = next ?? frankfurter;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * How many units of `to` one unit of `from` is worth on `date` (YYYY-MM-DD).
 * Future dates (planned expenses) use the latest rate.
 */
export async function getRate(from: string, to: string, date: string): Promise<RateResult> {
  if (from === to) return { rate: 1, rate_date: date, source: 'same' };
  const day = date > today() ? today() : date;
  const cached = await ExchangeRate.findOne({ base: from, quote: to, date: day }).lean();
  if (cached) return { rate: cached.rate, rate_date: cached.rate_date, source: cached.source as RateSource };

  let result: RateResult;
  try {
    const fetched = await provider(from, to, day === today() ? null : day);
    result = { rate: fetched.rate, rate_date: fetched.date, source: 'frankfurter' };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (from === 'EUR' && to === 'BAM') result = { rate: EUR_BAM, rate_date: day, source: 'peg' };
    else if (from === 'BAM' && to === 'EUR') result = { rate: 1 / EUR_BAM, rate_date: day, source: 'peg' };
    else throw new ApiError(503, 'Exchange rates are temporarily unavailable. Enter the exchange rate yourself (exchange_rate).');
  }
  // Today's rate can still change during the day; keep it for 6 hours. Past rates are final.
  const expires_at = day === today() ? new Date(Date.now() + 6 * 60 * 60 * 1000) : null;
  await ExchangeRate.updateOne(
    { base: from, quote: to, date: day },
    { $setOnInsert: { ...result, expires_at } },
    { upsert: true },
  );
  return result;
}
