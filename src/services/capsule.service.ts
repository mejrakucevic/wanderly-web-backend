import { Types } from 'mongoose';
import { CapsuleNote, DiaryPhoto, Profile, Trip, TripCapsule } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { CapsuleNoteInput, CreateCapsule } from '../validators/capsule.validator.js';
import { requireTripRole } from './access.service.js';
import { deleteFile, fileExists, isTripPhotoPath, signedUrl } from './storage.service.js';

/**
 * Time capsules of a trip: everyone in it (viewers too) can seal one message per capsule, with an
 * optional photo. Until the opening day nobody can read them, their authors included: no route
 * returns a sealed message or signs a link to a sealed photo, and such a photo can't be reused as
 * a cover or diary photo (which would get it a link). Days are counted in UTC.
 */
const NOT_FOUND = 'Time capsule not found.';
const BAD_DATE = 'Choose an opening date from tomorrow up to 10 years from now.';
const BAD_PHOTO = 'The photo must be a new photo you uploaded to this trip.';

/** Today in UTC, "YYYY-MM-DD". */
export const todayUtc = (now = new Date()) => now.toISOString().slice(0, 10);
/** A capsule is open from the start of its opening day (UTC). */
export const isOpen = (opensOn: string, now = new Date()) => opensOn <= todayUtc(now);

function checkOpeningDate(opensOn: string, now = new Date()) {
  const today = todayUtc(now);
  const limit = new Date(now);
  limit.setUTCFullYear(limit.getUTCFullYear() + 10);
  if (opensOn <= today || opensOn > todayUtc(limit)) throw new ApiError(400, BAD_DATE);
}

/** Only a file in my own folder of this trip that isn't used anywhere else yet. */
async function checkPhoto(path: string | null | undefined, tripId: string, userId: string) {
  if (!path) return;
  if (!isTripPhotoPath(path, tripId, userId) || !(await fileExists('trip-photos', path))) throw new ApiError(400, BAD_PHOTO);
  const used = await Trip.exists({ cover_image_path: path }) || await DiaryPhoto.exists({ storage_path: path }) || await CapsuleNote.exists({ photo_path: path });
  if (used) throw new ApiError(400, BAD_PHOTO);
}

/** True when the file is a photo in a capsule that is still sealed (callers then refuse to use or sign it). */
export async function isSealedCapsulePhoto(path: string) {
  const notes = await CapsuleNote.find({ photo_path: path }).select('capsule_id').lean();
  if (!notes.length) return false;
  const capsules = await TripCapsule.find({ _id: { $in: notes.map((n) => n.capsule_id) } }).select('opens_on').lean();
  return capsules.some((capsule) => !isOpen(capsule.opens_on));
}

type ProfileRow = { _id: Types.ObjectId; full_name?: string | null; username?: string | null };
const nameOf = (profile?: ProfileRow) => profile?.full_name?.trim() || profile?.username || null;

/** The trip's capsules; open ones include their messages, with photo links that work for about an hour. */
export async function listCapsules(userId: string, tripId: string) {
  const { trip, role } = await requireTripRole(userId, tripId, 'viewer');
  const capsules = await TripCapsule.find({ trip_id: trip._id }).sort({ opens_on: 1, created_at: 1, _id: 1 }).lean();
  const notes = await CapsuleNote.find({ capsule_id: { $in: capsules.map((c) => c._id) } }).sort({ created_at: 1, _id: 1 }).lean();
  const profiles = new Map((await Profile.find({ _id: { $in: [...new Set(notes.map((n) => String(n.user_id)))] } }).lean<ProfileRow[]>()).map((p) => [String(p._id), p]));
  return capsules.map((capsule) => {
    const open = isOpen(capsule.opens_on);
    const mine = notes.filter((note) => String(note.capsule_id) === String(capsule._id));
    return {
      id: String(capsule._id),
      title: capsule.title,
      opens_on: capsule.opens_on,
      is_open: open,
      created_at: capsule.created_at,
      can_delete: String(capsule.created_by) === userId || role === 'owner',
      i_added: mine.some((note) => String(note.user_id) === userId),
      authors: mine.map((note) => ({ user_id: String(note.user_id), name: nameOf(profiles.get(String(note.user_id))) })),
      // Sealed: nothing about the messages beyond who added one.
      notes: open ? mine.map((note) => ({
        id: String(note._id),
        user_id: String(note.user_id),
        name: nameOf(profiles.get(String(note.user_id))),
        message: note.message,
        has_photo: Boolean(note.photo_path),
        photo_url: note.photo_path ? signedUrl('trip-photos', note.photo_path) : null,
        created_at: note.created_at,
      })) : null,
    };
  });
}

async function sealNote(userId: string, tripId: string, capsuleId: Types.ObjectId | string, input: CapsuleNoteInput) {
  await checkPhoto(input.photo_path, tripId, userId);
  try {
    const note = await CapsuleNote.create({ capsule_id: capsuleId, trip_id: tripId, user_id: userId, message: input.message, photo_path: input.photo_path ?? null });
    return { id: String(note._id) };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new ApiError(409, 'You already sealed a message in this capsule.');
    throw error;
  }
}

/** A new capsule with my message as its first one. */
export async function createCapsule(userId: string, tripId: string, input: CreateCapsule) {
  await requireTripRole(userId, tripId, 'viewer');
  checkOpeningDate(input.opens_on);
  await checkPhoto(input.photo_path, tripId, userId);
  const capsule = await TripCapsule.create({ trip_id: tripId, created_by: userId, title: input.title, opens_on: input.opens_on });
  try {
    await sealNote(userId, tripId, capsule._id, input);
  } catch (error) {
    await TripCapsule.deleteOne({ _id: capsule._id });
    throw error;
  }
  return { id: String(capsule._id) };
}

async function findCapsule(tripId: string, capsuleId: string) {
  const capsule = Types.ObjectId.isValid(capsuleId) ? await TripCapsule.findOne({ _id: capsuleId, trip_id: tripId }) : null;
  if (!capsule) throw new ApiError(404, NOT_FOUND);
  return capsule;
}

/** Seals my message in a capsule of the trip: one per person, only while sealed. */
export async function addNote(userId: string, tripId: string, capsuleId: string, input: CapsuleNoteInput) {
  await requireTripRole(userId, tripId, 'viewer');
  const capsule = await findCapsule(tripId, capsuleId);
  if (isOpen(capsule.opens_on)) throw new ApiError(409, 'This capsule is already open.');
  return sealNote(userId, tripId, capsule._id, input);
}

/** Takes my message out again, only while sealed; its photo file goes too. */
export async function removeNote(userId: string, tripId: string, capsuleId: string) {
  await requireTripRole(userId, tripId, 'viewer');
  const capsule = await findCapsule(tripId, capsuleId);
  if (isOpen(capsule.opens_on)) throw new ApiError(409, 'This capsule is already open.');
  const note = await CapsuleNote.findOneAndDelete({ capsule_id: capsule._id, user_id: userId });
  if (!note) throw new ApiError(404, 'Message not found.');
  await deleteFile('trip-photos', note.photo_path);
}

/** Deletes a capsule with everyone's messages and photos: whoever started it, or the trip's owner. */
export async function deleteCapsule(userId: string, tripId: string, capsuleId: string) {
  const { role } = await requireTripRole(userId, tripId, 'viewer');
  const capsule = await findCapsule(tripId, capsuleId);
  if (String(capsule.created_by) !== userId && role !== 'owner') throw new ApiError(403, 'Only whoever started this capsule, or the trip owner, can delete it.');
  await deleteCapsuleRows({ _id: capsule._id });
}

/** Deletes capsules and every message and photo in them (a capsule, or all of a trip's). */
export async function deleteCapsuleRows(filter: { _id?: Types.ObjectId; trip_id?: Types.ObjectId | string | { $in: Types.ObjectId[] } }) {
  const ids = await TripCapsule.find(filter).distinct('_id');
  if (!ids.length) return;
  const notes = await CapsuleNote.find({ capsule_id: { $in: ids } }).select('photo_path').lean();
  await Promise.all(notes.map((note) => deleteFile('trip-photos', note.photo_path)));
  await CapsuleNote.deleteMany({ capsule_id: { $in: ids } });
  await TripCapsule.deleteMany({ _id: { $in: ids } });
}

/** Someone left the trip, or their account is going: their messages and photos go (in one trip, or all). */
export async function deleteNotesOf(userId: string, tripId?: Types.ObjectId | string) {
  const filter = tripId ? { user_id: userId, trip_id: tripId } : { user_id: userId };
  const notes = await CapsuleNote.find(filter).select('photo_path').lean();
  await Promise.all(notes.map((note) => deleteFile('trip-photos', note.photo_path)));
  await CapsuleNote.deleteMany(filter);
}

/** For the data export: my messages only once their capsule is open; sealed ones only say so. */
export async function exportNotesOf(userId: string) {
  const notes = await CapsuleNote.find({ user_id: userId }).sort({ created_at: 1 }).lean();
  const capsules = new Map((await TripCapsule.find({ _id: { $in: notes.map((n) => n.capsule_id) } }).lean()).map((c) => [String(c._id), c]));
  return notes.flatMap((note) => {
    const capsule = capsules.get(String(note.capsule_id));
    if (!capsule) return [];
    const open = isOpen(capsule.opens_on);
    return [{
      capsule: capsule.title, trip_id: String(capsule.trip_id), opens_on: capsule.opens_on, sealed: !open,
      message: open ? note.message : null, has_photo: open ? Boolean(note.photo_path) : null, created_at: note.created_at,
    }];
  });
}
