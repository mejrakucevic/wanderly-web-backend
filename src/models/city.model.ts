import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

/**
 * Cities I have been to or want to visit (same fields as the app's user_cities). `place_id` is the
 * OpenStreetMap ID from the city search (N/W/R + number), so the same city is listed once per user.
 */
const citySchema = new Schema({
  user_id: ownerRef,
  place_id: { type: String, required: true, match: /^[NWR][0-9]{1,15}$/ },
  name: { type: String, required: true, maxlength: 120 },
  country_code: { type: String, required: true, match: /^[A-Z]{2}$/ },
  region: { type: String, default: null, maxlength: 120 },
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  status: { type: String, enum: ['visited', 'wishlist'], default: 'visited' },
  visited_at: { ...dateString, default: null },
}, schemaOptions);

citySchema.index({ user_id: 1, place_id: 1 }, { unique: true });
citySchema.index({ user_id: 1, country_code: 1, name: 1 });

export const City = model('City', citySchema, 'user_cities');
