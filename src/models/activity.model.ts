import { model, Schema } from 'mongoose';
import { placeSchema } from './place.schema.js';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

// Trip plan items: stays, transport, activities, food and other bookings.
const activitySchema = new Schema({
  user_id: ownerRef,
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  location_id: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
  place: { type: placeSchema, default: null },
  category: { type: String, enum: ['stay', 'transport', 'activity', 'food', 'other'], default: 'activity' },
  title: { type: String, required: true, maxlength: 150 },
  description: { type: String, default: null, maxlength: 10000 },
  activity_date: { ...dateString, required: true },
  end_date: { ...dateString, default: null },
  start_time: { type: String, default: null, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  cost: { type: Number, default: null, min: 0 },
  sort_order: { type: Number, default: 0, min: 0 },
  icon: { type: String, default: null, match: /^[a-z-]{1,40}$/ },
  // Never accepted from clients; reserved for a future server-side AI endpoint.
  ai_generated: { type: Boolean, default: false },
}, schemaOptions);

activitySchema.index({ user_id: 1, trip_id: 1, activity_date: 1 });

export const Activity = model('Activity', activitySchema, 'trip_activities');
