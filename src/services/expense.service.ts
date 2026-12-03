import { Expense } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateExpense, UpdateExpense } from '../validators/expense.validator.js';
import { accessibleTripIds, requireTripRecord, requireTripRole } from './access.service.js';

const NOT_FOUND = 'Expense not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

/** Expenses of one trip, or of every trip the user can see. Every member sees the trip's spending. */
export async function listExpenses(userId: string, { limit, offset }: Page, tripId?: string) {
  if (tripId) await requireTripRole(userId, tripId, 'viewer');
  const filter = tripId ? { trip_id: tripId } : { trip_id: { $in: await accessibleTripIds(userId) } };
  return Expense.find(filter).sort({ expense_date: -1, created_at: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getExpense(userId: string, id: string) {
  const { record } = await requireTripRecord(await Expense.findById(id), userId, 'viewer', NOT_FOUND);
  return record;
}

/** Editors and the owner add expenses; `user_id` records who added it. */
export async function createExpense(userId: string, input: CreateExpense) {
  await requireTripRole(userId, input.trip_id, 'editor', 'The linked trip was not found.');
  return Expense.create({ ...input, user_id: userId });
}

export async function updateExpense(userId: string, id: string, input: UpdateExpense) {
  await requireTripRecord(await Expense.findById(id), userId, 'editor', NOT_FOUND);
  const expense = await Expense.findByIdAndUpdate(id, { $set: input }, UPDATE_OPTIONS);
  if (!expense) throw new ApiError(404, NOT_FOUND);
  return expense;
}

export async function deleteExpense(userId: string, id: string) {
  await requireTripRecord(await Expense.findById(id), userId, 'editor', NOT_FOUND);
  await Expense.deleteOne({ _id: id });
}
