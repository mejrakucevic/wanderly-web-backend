import { deleteCapsuleRows } from './capsule.service.js';
import { Activity, CapsuleNote, Checklist, DiaryEntry, DiaryPhoto, Expense, ShareLink, Trip, TripInvite, TripMember } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateTrip, UpdateTrip } from '../validators/trip.validator.js';
import { requireTripRole, withRole } from './access.service.js';
import { deleteTripPhotoRows } from './photo.service.js';
import { deleteFile, deleteTripFiles, fileExists, isTripPhotoPath } from './storage.service.js';
import { repriceTripExpenses } from './expense.service.js';

const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

function checkDateOrder(start: string, end: string) {
  if (end < start) throw new ApiError(400, 'The end date cannot be before the start date.');
}

/** Trips the user owns and trips shared with them, newest first, each with the user's role. */
export async function listTrips(userId: string, { limit, offset }: Page) {
  const memberships = await TripMember.find({ user_id: userId }).select('trip_id role').lean();
  const roles = new Map(memberships.map((member) => [String(member.trip_id), member.role as 'editor' | 'viewer']));
  const trips = await Trip.find({ $or: [{ user_id: userId }, { _id: { $in: [...roles.keys()] } }] })
    .sort({ created_at: -1, _id: 1 }).skip(offset).limit(limit);
  return trips.map((trip) => withRole(trip, String(trip.user_id) === userId ? 'owner' : roles.get(trip.id as string)!));
}

export async function getTrip(userId: string, id: string) {
  const { trip, role } = await requireTripRole(userId, id, 'viewer');
  return withRole(trip, role);
}

export async function createTrip(userId: string, input: CreateTrip) {
  checkDateOrder(input.start_date, input.end_date);
  // The photo folder needs the trip's ID, so a cover is added after the trip exists.
  if (input.cover_image_path) throw new ApiError(400, 'Add a cover photo after creating the trip.');
  return withRole(await Trip.create({ ...input, user_id: userId }), 'owner');
}

/** Only the owner changes the trip itself; editors work on its plan and expenses. */
export async function updateTrip(userId: string, id: string, input: UpdateTrip) {
  const { trip: existing } = await requireTripRole(userId, id, 'owner');
  checkDateOrder(input.start_date ?? existing.start_date, input.end_date ?? existing.end_date);
  if (input.cover_image_path && (!isTripPhotoPath(input.cover_image_path, id, userId) || !(await fileExists('trip-photos', input.cover_image_path))
    || await CapsuleNote.exists({ photo_path: input.cover_image_path }))) { // a time capsule photo stays sealed
    throw new ApiError(400, 'The cover must be a photo in your own folder of this trip.');
  }
  const currencyChanged = input.currency !== undefined && input.currency !== existing.currency;
  // Old expenses without a currency were in the old trip currency; say so before it changes.
  if (currencyChanged) await Expense.updateMany({ trip_id: existing._id, currency: null }, { $set: { currency: existing.currency } });
  const trip = await Trip.findByIdAndUpdate(id, { $set: input }, UPDATE_OPTIONS);
  if (!trip) throw new ApiError(404, 'Trip not found.');
  // Balances are kept in the trip currency, so every expense is converted again.
  if (currencyChanged) await repriceTripExpenses(trip);
  // A replaced or removed cover file goes, unless a diary entry still shows it.
  const oldCover = existing.cover_image_path;
  if (input.cover_image_path !== undefined && oldCover && oldCover !== trip.cover_image_path && oldCover.split('/').length === 3
    && !(await DiaryPhoto.exists({ storage_path: oldCover }))) await deleteFile('trip-photos', oldCover);
  return withRole(trip, 'owner');
}

/** Deleting a trip also deletes everything in it (from all members), its members, invites and share links. */
export async function deleteTrip(userId: string, id: string) {
  const { trip } = await requireTripRole(userId, id, 'owner');
  await Trip.deleteOne({ _id: trip._id });
  const linked = { trip_id: trip._id };
  await deleteTripPhotoRows(trip._id);
  await deleteCapsuleRows({ trip_id: trip._id });
  await deleteTripFiles(String(trip._id));
  await Promise.all([
    Activity.deleteMany(linked), Expense.deleteMany(linked), DiaryEntry.deleteMany(linked),
    TripMember.deleteMany(linked), TripInvite.deleteMany(linked), ShareLink.deleteMany(linked), Checklist.deleteMany(linked),
  ]);
}
