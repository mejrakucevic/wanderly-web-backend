import { Expense } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateExpense, UpdateExpense } from '../validators/expense.validator.js';
import { requireOwnedTrip } from './ownership.service.js';

const NOT_FOUND = 'Expense not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

export function listExpenses(userId: string, { limit, offset }: Page, tripId?: string) {
  const filter = tripId ? { user_id: userId, trip_id: tripId } : { user_id: userId };
  return Expense.find(filter).sort({ expense_date: -1, created_at: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getExpense(userId: string, id: string) {
  const expense = await Expense.findOne({ _id: id, user_id: userId });
  if (!expense) throw new ApiError(404, NOT_FOUND);
  return expense;
}

export async function createExpense(userId: string, input: CreateExpense) {
  await requireOwnedTrip(userId, input.trip_id);
  return Expense.create({ ...input, user_id: userId });
}

export async function updateExpense(userId: string, id: string, input: UpdateExpense) {
  const expense = await Expense.findOneAndUpdate({ _id: id, user_id: userId }, { $set: input }, UPDATE_OPTIONS);
  if (!expense) throw new ApiError(404, NOT_FOUND);
  return expense;
}

export async function deleteExpense(userId: string, id: string) {
  const { deletedCount } = await Expense.deleteOne({ _id: id, user_id: userId });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
}
