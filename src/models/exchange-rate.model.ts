import { model, Schema } from 'mongoose';

/**
 * Cached exchange rates, one row per currency pair and day, so the public rate API is asked
 * at most once per pair and day. Rates for past days never change and are kept; today's rate
 * is refreshed after a few hours (TTL on expires_at).
 */
const exchangeRateSchema = new Schema({
  base: { type: String, required: true, match: /^[A-Z]{3}$/ },
  quote: { type: String, required: true, match: /^[A-Z]{3}$/ },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // the day that was asked for
  rate: { type: Number, required: true, min: 0 },
  rate_date: { type: String, required: true }, // the day the rate is from (weekends use Friday)
  source: { type: String, required: true },
  expires_at: { type: Date, default: null, expires: 0 },
}, { versionKey: false, timestamps: { createdAt: 'fetched_at', updatedAt: false } });

exchangeRateSchema.index({ base: 1, quote: 1, date: 1 }, { unique: true });

export const ExchangeRate = model('ExchangeRate', exchangeRateSchema, 'exchange_rates');
