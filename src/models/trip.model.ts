import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

const tripSchema = new Schema({
  user_id: ownerRef,
  title: { type: String, required: true, maxlength: 150 },
  destination: { type: String, required: true, maxlength: 200 },
  start_date: { ...dateString, required: true },
  end_date: { ...dateString, required: true },
  description: { type: String, default: null, maxlength: 10000 },
  cover_image_path: { type: String, default: null, maxlength: 1024 },
  budget: { type: Number, default: 0, min: 0 },
  currency: { type: String, default: 'EUR', match: /^[A-Z]{3}$/ },
}, schemaOptions);

tripSchema.index({ user_id: 1, created_at: -1 });

export const Trip = model('Trip', tripSchema, 'trips');
