import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

// One row per country per user: either already visited, or on the wishlist.
const countrySchema = new Schema({
  user_id: ownerRef,
  country_code: { type: String, required: true, match: /^[A-Z]{2}$/ },
  status: { type: String, required: true, enum: ['visited', 'wishlist'] },
  visited_at: { ...dateString, default: null },
}, schemaOptions);

countrySchema.index({ user_id: 1, country_code: 1 }, { unique: true });

export const Country = model('Country', countrySchema, 'user_countries');
