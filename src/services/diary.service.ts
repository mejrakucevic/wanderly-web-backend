import { DiaryEntry } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { deletePhotosOf } from './photo.service.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateDiary, UpdateDiary } from '../validators/diary.validator.js';
import { accessibleTripIds, getTripAccess, requireTripRole } from './access.service.js';
import { requireOwnedLocation } from './ownership.service.js';

const NOT_FOUND = 'Diary entry not found.';
const LINKED_TRIP_NOT_FOUND = 'The linked trip was not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;
// Entries other members can read: shared with the trip, or public (share links) which includes the trip.
const SHARED: ('trip' | 'public')[] = ['trip', 'public'];

/**
 * The diary is personal: everyone writes their own entries, which stay private unless the
 * author sets visibility to "trip". Only the author can change or delete an entry.
 */
export async function listEntries(userId: string, { limit, offset }: Page, tripId?: string) {
  let filter;
  if (tripId) {
    await requireTripRole(userId, tripId, 'viewer');
    filter = { trip_id: tripId, $or: [{ user_id: userId }, { visibility: { $in: SHARED } }] };
  } else {
    filter = { $or: [{ user_id: userId }, { trip_id: { $in: await accessibleTripIds(userId) }, visibility: { $in: SHARED } }] };
  }
  return DiaryEntry.find(filter).sort({ entry_date: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getEntry(userId: string, id: string) {
  const entry = await DiaryEntry.findById(id);
  if (!entry) throw new ApiError(404, NOT_FOUND);
  if (String(entry.user_id) === userId) return entry;
  // Another member's entry: only when shared with the trip and the user still has access to the trip.
  if (entry.visibility !== 'private' && (await getTripAccess(userId, String(entry.trip_id)))) return entry;
  throw new ApiError(404, NOT_FOUND);
}

/** Any member, viewers included, can keep a diary for the trip. */
export async function createEntry(userId: string, input: CreateDiary) {
  await requireTripRole(userId, input.trip_id, 'viewer', LINKED_TRIP_NOT_FOUND);
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  return DiaryEntry.create({ ...input, user_id: userId });
}

export async function updateEntry(userId: string, id: string, input: UpdateDiary) {
  if (input.trip_id) await requireTripRole(userId, input.trip_id, 'viewer', LINKED_TRIP_NOT_FOUND);
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  const entry = await DiaryEntry.findOneAndUpdate({ _id: id, user_id: userId }, { $set: input }, UPDATE_OPTIONS);
  if (!entry) throw new ApiError(404, NOT_FOUND);
  return entry;
}

export async function deleteEntry(userId: string, id: string) {
  const { deletedCount } = await DiaryEntry.deleteOne({ _id: id, user_id: userId });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
  await deletePhotosOf([id]); // its photos and their files go too
}
