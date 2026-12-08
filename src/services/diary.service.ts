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
const FEED_NEEDS_PUBLIC = 'Only public entries can be posted to the feed. Set "Who can read it" to Public.';

/** The input without `in_feed`, which is stored as `posted_at`. */
function withoutFeedFlag<T extends { in_feed?: boolean }>(input: T): Omit<T, 'in_feed'> {
  const fields = { ...input };
  delete fields.in_feed;
  return fields;
}

/**
 * Turns `in_feed` into `posted_at`: posting needs a public entry and keeps the first posting time;
 * taking it off, or making the entry less than public, removes it from the feed.
 */
function feedChange(input: { in_feed?: boolean; visibility?: string }, current?: { visibility: string; posted_at: Date | null }) {
  const visibility = input.visibility ?? current?.visibility ?? 'private';
  if (input.in_feed === true) {
    if (visibility !== 'public') throw new ApiError(400, FEED_NEEDS_PUBLIC);
    return { posted_at: current?.posted_at ?? new Date() };
  }
  if (input.in_feed === false || visibility !== 'public') return { posted_at: null };
  return {};
}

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
  const fields = withoutFeedFlag(input);
  return DiaryEntry.create({ ...fields, ...feedChange(input), user_id: userId });
}

export async function updateEntry(userId: string, id: string, input: UpdateDiary) {
  if (input.trip_id) await requireTripRole(userId, input.trip_id, 'viewer', LINKED_TRIP_NOT_FOUND);
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  const fields = withoutFeedFlag(input);
  let feed = {};
  if (input.in_feed !== undefined || input.visibility !== undefined) {
    const current = await DiaryEntry.findOne({ _id: id, user_id: userId }).select('visibility posted_at').lean();
    if (!current) throw new ApiError(404, NOT_FOUND);
    feed = feedChange(input, { visibility: current.visibility, posted_at: current.posted_at ?? null });
  }
  const entry = await DiaryEntry.findOneAndUpdate({ _id: id, user_id: userId }, { $set: { ...fields, ...feed } }, UPDATE_OPTIONS);
  if (!entry) throw new ApiError(404, NOT_FOUND);
  return entry;
}

export async function deleteEntry(userId: string, id: string) {
  const { deletedCount } = await DiaryEntry.deleteOne({ _id: id, user_id: userId });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
  await deletePhotosOf([id]); // its photos and their files go too
}
