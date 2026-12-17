import type { Types } from 'mongoose';
import { CapsuleNote, DiaryEntry, DiaryPhoto } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { getEntry } from './diary.service.js';
import { deleteFile, fileExists, isTripPhotoPath, signedUrl } from './storage.service.js';

/**
 * Photos of diary entries (same rules as the app): the site uploads the file to the trip's
 * "trip-photos" folder first (POST /api/storage/trip-photos?trip_id=…), then registers it here.
 * Anyone who can read the entry sees its photos; only the author adds or removes them.
 */
export const MAX_PHOTOS_PER_ENTRY = 10;
const NOT_YOURS = 'The photo must be a file in your own folder of this trip.';

/** The entry's photos in order, each with a link that works for about an hour. */
export async function listPhotos(userId: string, entryId: string) {
  await getEntry(userId, entryId); // 404 unless the user may read the entry
  const photos = await DiaryPhoto.find({ entry_id: entryId }).sort({ sort_order: 1, created_at: 1 });
  return photos.map((photo) => ({ ...photo.toJSON(), url: signedUrl('trip-photos', photo.storage_path) }));
}

async function ownEntry(userId: string, entryId: string) {
  const entry = await getEntry(userId, entryId);
  if (String(entry.user_id) !== userId) throw new ApiError(403, 'Only the author can change the photos of an entry.');
  return entry;
}

export async function addPhoto(userId: string, entryId: string, storagePath: string) {
  const entry = await ownEntry(userId, entryId);
  if (!isTripPhotoPath(storagePath, String(entry.trip_id), userId) || !(await fileExists('trip-photos', storagePath))) throw new ApiError(400, NOT_YOURS);
  // A time capsule photo stays sealed: it can't get a link through a diary entry.
  if (await CapsuleNote.exists({ photo_path: storagePath })) throw new ApiError(400, NOT_YOURS);
  const existing = await DiaryPhoto.find({ entry_id: entryId }).select('sort_order').lean();
  if (existing.length >= MAX_PHOTOS_PER_ENTRY) throw new ApiError(400, `An entry can have at most ${MAX_PHOTOS_PER_ENTRY} photos.`);
  const photo = await DiaryPhoto.create({
    entry_id: entryId,
    user_id: userId,
    storage_path: storagePath,
    sort_order: existing.reduce((max, row) => Math.max(max, row.sort_order + 1), 0),
  });
  return { ...photo.toJSON(), url: signedUrl('trip-photos', photo.storage_path) };
}

export async function deletePhoto(userId: string, entryId: string, photoId: string) {
  await ownEntry(userId, entryId);
  const photo = await DiaryPhoto.findOneAndDelete({ _id: photoId, entry_id: entryId, user_id: userId });
  if (!photo) throw new ApiError(404, 'Photo not found.');
  await deleteFile('trip-photos', photo.storage_path);
}

/** Removes the photos (rows and files) of entries that are being deleted. */
export async function deletePhotosOf(entryIds: (string | Types.ObjectId)[]) {
  const photos = await DiaryPhoto.find({ entry_id: { $in: entryIds } }).lean();
  await DiaryPhoto.deleteMany({ entry_id: { $in: entryIds } });
  await Promise.all(photos.map((photo) => deleteFile('trip-photos', photo.storage_path)));
}

/** Photo rows of every entry in a trip (used when the trip goes). */
export async function deleteTripPhotoRows(tripId: string | Types.ObjectId) {
  const entries = await DiaryEntry.find({ trip_id: tripId }).distinct('_id');
  await DiaryPhoto.deleteMany({ entry_id: { $in: entries } });
}
