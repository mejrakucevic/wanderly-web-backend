import { model, Schema } from 'mongoose';

/**
 * Place search results, cached for a week per query, so typing the same search again
 * (or another user searching the same thing) does not call the geocoder again.
 */
const geocodeCacheSchema = new Schema({
  _id: { type: String }, // normalised query + bias, see geo.service
  results: { type: Schema.Types.Mixed, required: true },
  expires_at: { type: Date, required: true, expires: 0 },
}, { versionKey: false });

export const GeocodeCache = model('GeocodeCache', geocodeCacheSchema, 'geocode_cache');
