import { Activity, DiaryEntry, ShareLink, Trip } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { createSecretToken, hashSecretToken } from '../utils/secret-token.js';
import type { CreateShareLink, UpdateShareLink } from '../validators/share-link.validator.js';
import { requireTripRole } from './access.service.js';
import { signedUrl } from './storage.service.js';

const NOT_FOUND = 'Share link not found.';
const INVALID_LINK = 'This link is invalid or has expired.';

/** Only what a map pin needs; the provider id stays private. */
function publicPlace(place: { name: string; address?: string | null; lat: number; lng: number } | null | undefined) {
  return place ? { name: place.name, address: place.address ?? null, lat: place.lat, lng: place.lng } : null;
}

/** Creates a public link (owner only). The secret token is returned only here, once. */
export async function createShareLink(userId: string, tripId: string, input: CreateShareLink) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  const token = createSecretToken();
  const { expires_in_days, ...options } = input;
  const link = await ShareLink.create({
    ...options,
    trip_id: trip._id,
    token_hash: hashSecretToken(token),
    created_by: userId,
    expires_at: expires_in_days ? new Date(Date.now() + expires_in_days * 24 * 60 * 60 * 1000) : null,
  });
  return { ...link.toJSON(), token };
}

export async function listShareLinks(userId: string, tripId: string) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  return ShareLink.find({ trip_id: trip._id, $or: [{ expires_at: null }, { expires_at: { $gt: new Date() } }] }).sort({ created_at: -1 });
}

export async function updateShareLink(userId: string, tripId: string, linkId: string, input: UpdateShareLink) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  const link = await ShareLink.findOneAndUpdate({ _id: linkId, trip_id: trip._id }, { $set: input }, { returnDocument: 'after', runValidators: true });
  if (!link) throw new ApiError(404, NOT_FOUND);
  return link;
}

/** Deleting the link is how it is revoked: it stops working immediately. */
export async function deleteShareLink(userId: string, tripId: string, linkId: string) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  const { deletedCount } = await ShareLink.deleteOne({ _id: linkId, trip_id: trip._id });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
}

/**
 * What a visitor without an account sees. Built field by field (never a whole document), so
 * nothing private can slip through: no IDs, emails, costs, expenses, budget, members,
 * locations, private notes or non-public diary entries.
 */
export async function getPublicTrip(token: string) {
  const link = await ShareLink.findOneAndUpdate(
    { token_hash: hashSecretToken(token), $or: [{ expires_at: null }, { expires_at: { $gt: new Date() } }] },
    { $inc: { view_count: 1 }, $set: { last_viewed_at: new Date() } },
  );
  const trip = link && (await Trip.findById(link.trip_id).lean());
  if (!link || !trip) throw new ApiError(404, INVALID_LINK);

  const [plan, diary] = await Promise.all([
    link.show_plan ? Activity.find({ trip_id: trip._id }).sort({ activity_date: 1, start_time: 1, sort_order: 1, _id: 1 }).lean() : [],
    link.show_diary ? DiaryEntry.find({ trip_id: trip._id, visibility: 'public' }).sort({ entry_date: 1, _id: 1 }).lean() : [],
  ]);
  return {
    trip: {
      title: trip.title,
      destination: trip.destination,
      start_date: trip.start_date,
      end_date: trip.end_date,
      description: trip.description,
      cover_image_path: trip.cover_image_path,
      cover_url: trip.cover_image_path && trip.cover_image_path.split('/').length === 3 ? signedUrl('trip-photos', trip.cover_image_path) : null,
    },
    plan: link.show_plan
      ? plan.map((item) => ({
        category: item.category,
        icon: item.icon,
        title: item.title,
        description: item.description,
        activity_date: item.activity_date,
        end_date: item.end_date,
        start_time: item.start_time,
        place: publicPlace(item.place),
      }))
      : null,
    diary: link.show_diary
      ? diary.map((entry) => ({ title: entry.title, content: entry.content, entry_date: entry.entry_date, place: publicPlace(entry.place) }))
      : null,
  };
}
