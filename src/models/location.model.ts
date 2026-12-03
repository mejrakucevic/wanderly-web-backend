import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

// Saved places. No endpoints yet; diary entries and plan items may link to an owned location.
const locationSchema = new Schema({
  user_id: ownerRef,
  name: { type: String, required: true, maxlength: 200 },
  city: { type: String, default: null },
  country: { type: String, default: null },
  country_code: { type: String, default: null, match: /^[A-Z]{2}$/ },
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  status: { type: String, enum: ['visited', 'wishlist'], default: 'wishlist' },
  visited_at: { ...dateString, default: null },
  notes: { type: String, default: null },
}, schemaOptions);

export const Location = model('Location', locationSchema, 'locations');
