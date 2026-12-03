import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

/** One person's part of an expense. */
const shareSchema = new Schema({
  user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true, min: 0 }, // in the expense currency
  amount_in_base: { type: Number, required: true, min: 0 }, // in the trip currency
  percent: { type: Number, default: null, min: 0, max: 100 }, // kept for percent splits, to re-split a new amount
}, { _id: false });

/**
 * Money spent on a trip. It can be in any currency and split between trip members.
 * The exchange rate is frozen when the expense is saved, so old expenses never change
 * when rates move. `user_id` is who entered it; `paid_by` is who paid.
 */
const expenseSchema = new Schema({
  user_id: ownerRef,
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  title: { type: String, required: true, maxlength: 150 },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: null, match: /^[A-Z]{3}$/ }, // null on old rows: the trip currency
  category: { type: String, required: true, enum: ['accommodation', 'transport', 'food', 'activities', 'other'] },
  expense_date: { ...dateString, default: () => new Date().toISOString().slice(0, 10) },
  paid_by: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // null on old rows: user_id
  split_type: { type: String, enum: ['equal', 'exact', 'percent'], default: 'equal' },
  shares: { type: [shareSchema], default: [] }, // empty on old rows: all of it is the payer's
  amount_in_base: { type: Number, default: null, min: 0 },
  fx: {
    base: { type: String, match: /^[A-Z]{3}$/ }, // the trip currency at the time
    rate: { type: Number, min: 0 },
    rate_date: { type: String },
    source: { type: String, enum: ['same', 'frankfurter', 'peg', 'manual'] },
  },
  // A payment between members to settle debts ("Ana paid Marko back 20 EUR"), not spending.
  is_settlement: { type: Boolean, default: false },
}, schemaOptions);

expenseSchema.index({ trip_id: 1, expense_date: -1 });
expenseSchema.index({ user_id: 1, trip_id: 1, expense_date: -1 });

export const Expense = model('Expense', expenseSchema, 'expenses');
