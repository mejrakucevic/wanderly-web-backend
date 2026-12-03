import { DiaryEntry } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateDiary, UpdateDiary } from '../validators/diary.validator.js';
import { requireOwnedLocation, requireOwnedTrip } from './ownership.service.js';

const NOT_FOUND = 'Diary entry not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

export function listEntries(userId: string, { limit, offset }: Page, tripId?: string) {
  const filter = tripId ? { user_id: userId, trip_id: tripId } : { user_id: userId };
  return DiaryEntry.find(filter).sort({ entry_date: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getEntry(userId: string, id: string) {
  const entry = await DiaryEntry.findOne({ _id: id, user_id: userId });
  if (!entry) throw new ApiError(404, NOT_FOUND);
  return entry;
}

export async function createEntry(userId: string, input: CreateDiary) {
  await requireOwnedTrip(userId, input.trip_id);
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  return DiaryEntry.create({ ...input, user_id: userId });
}

export async function updateEntry(userId: string, id: string, input: UpdateDiary) {
  if (input.trip_id) await requireOwnedTrip(userId, input.trip_id);
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  const entry = await DiaryEntry.findOneAndUpdate({ _id: id, user_id: userId }, { $set: input }, UPDATE_OPTIONS);
  if (!entry) throw new ApiError(404, NOT_FOUND);
  return entry;
}

export async function deleteEntry(userId: string, id: string) {
  const { deletedCount } = await DiaryEntry.deleteOne({ _id: id, user_id: userId });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
}
