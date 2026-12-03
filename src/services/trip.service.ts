import { Activity, DiaryEntry, Expense, Trip } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateTrip, UpdateTrip } from '../validators/trip.validator.js';

const NOT_FOUND = 'Trip not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

function checkDateOrder(start: string, end: string) {
  if (end < start) throw new ApiError(400, 'The end date cannot be before the start date.');
}

export function listTrips(userId: string, { limit, offset }: Page) {
  return Trip.find({ user_id: userId }).sort({ created_at: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getTrip(userId: string, id: string) {
  const trip = await Trip.findOne({ _id: id, user_id: userId });
  if (!trip) throw new ApiError(404, NOT_FOUND);
  return trip;
}

export async function createTrip(userId: string, input: CreateTrip) {
  checkDateOrder(input.start_date, input.end_date);
  return Trip.create({ ...input, user_id: userId });
}

export async function updateTrip(userId: string, id: string, input: UpdateTrip) {
  const existing = await Trip.findOne({ _id: id, user_id: userId }).select('start_date end_date').lean();
  if (!existing) throw new ApiError(404, NOT_FOUND);
  checkDateOrder(input.start_date ?? existing.start_date, input.end_date ?? existing.end_date);
  const trip = await Trip.findOneAndUpdate({ _id: id, user_id: userId }, { $set: input }, UPDATE_OPTIONS);
  if (!trip) throw new ApiError(404, NOT_FOUND);
  return trip;
}

/** Deleting a trip also deletes its plan items, expenses and diary entries. */
export async function deleteTrip(userId: string, id: string) {
  const trip = await Trip.findOneAndDelete({ _id: id, user_id: userId });
  if (!trip) throw new ApiError(404, NOT_FOUND);
  const linked = { trip_id: trip._id, user_id: userId };
  await Promise.all([Activity.deleteMany(linked), Expense.deleteMany(linked), DiaryEntry.deleteMany(linked)]);
}
