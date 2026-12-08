import { model, Schema } from 'mongoose';
import { ownerRef, schemaOptions } from './schema-options.js';

export const MAX_ITEMS = 300;
export const MAX_LISTS_PER_TRIP = 50;

const itemSchema = new Schema({
  text: { type: String, required: true, maxlength: 200 },
  checked: { type: Boolean, default: false },
  quantity: { type: Number, default: 1, min: 1, max: 99 },
  // Free text, so lists can use their own groups; templates use Documents, Clothes, Toiletries…
  category: { type: String, default: null, maxlength: 40 },
  // Who takes care of it (a trip member); viewers may tick items assigned to them.
  assigned_to: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  checked_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  checked_at: { type: Date, default: null },
}, { _id: true, versionKey: false, toJSON: schemaOptions.toJSON });

/**
 * Packing lists and to-do lists of a trip. A shared list is read by everyone in the trip and
 * changed by the owner and editors. A personal list ("my suitcase") is only for the person who
 * made it, so viewers can have one too.
 */
const checklistSchema = new Schema({
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  user_id: ownerRef, // who made it
  title: { type: String, required: true, maxlength: 100 },
  kind: { type: String, enum: ['packing', 'todo'], default: 'packing' },
  personal: { type: Boolean, default: false },
  items: {
    type: [itemSchema],
    default: [],
    validate: { validator: (items: unknown[]) => items.length <= MAX_ITEMS, message: `A list can have at most ${MAX_ITEMS} items.` },
  },
}, schemaOptions);

checklistSchema.index({ trip_id: 1, created_at: 1 });

export const Checklist = model('Checklist', checklistSchema, 'checklists');
