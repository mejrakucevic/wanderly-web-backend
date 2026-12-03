import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

// Money actually spent, in the trip's currency.
const expenseSchema = new Schema({
  user_id: ownerRef,
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  title: { type: String, required: true, maxlength: 150 },
  amount: { type: Number, required: true, min: 0 },
  category: { type: String, required: true, enum: ['accommodation', 'transport', 'food', 'activities', 'other'] },
  expense_date: { ...dateString, default: () => new Date().toISOString().slice(0, 10) },
}, schemaOptions);

expenseSchema.index({ user_id: 1, trip_id: 1, expense_date: -1 });

export const Expense = model('Expense', expenseSchema, 'expenses');
