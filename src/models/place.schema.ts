import { Schema } from 'mongoose';

/**
 * A place pinned on a plan item or diary entry: a name and its coordinates, usually picked
 * from the place search (GET /api/places/search). Stored on the record itself, so everyone in
 * the trip sees the same pin (saved `locations` belong to one user).
 */
export const placeSchema = new Schema({
  name: { type: String, required: true, maxlength: 200 },
  address: { type: String, default: null, maxlength: 300 },
  lat: { type: Number, required: true, min: -90, max: 90 },
  lng: { type: Number, required: true, min: -180, max: 180 },
  country_code: { type: String, default: null, match: /^[A-Z]{2}$/ },
  // Where it came from, e.g. "osm:W244890529", to recognise the same place again.
  provider_id: { type: String, default: null, maxlength: 100 },
}, { _id: false });
