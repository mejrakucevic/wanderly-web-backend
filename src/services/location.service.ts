import { Activity, DiaryEntry, Location } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateLocation, UpdateLocation } from '../validators/location.validator.js';

const NOT_FOUND = 'Location not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

export function listLocations(userId: string, { limit, offset }: Page, status?: 'visited' | 'wishlist') {
  const filter = status ? { user_id: userId, status } : { user_id: userId };
  return Location.find(filter).sort({ created_at: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getLocation(userId: string, id: string) {
  const location = await Location.findOne({ _id: id, user_id: userId });
  if (!location) throw new ApiError(404, NOT_FOUND);
  return location;
}

export function createLocation(userId: string, input: CreateLocation) {
  // A wishlist place has no visit date.
  const visited_at = input.status === 'visited' ? input.visited_at ?? null : null;
  return Location.create({ ...input, visited_at, user_id: userId });
}

export async function updateLocation(userId: string, id: string, input: UpdateLocation) {
  const update = input.status === 'wishlist' ? { ...input, visited_at: null } : input;
  const location = await Location.findOneAndUpdate({ _id: id, user_id: userId }, { $set: update }, UPDATE_OPTIONS);
  if (!location) throw new ApiError(404, NOT_FOUND);
  return location;
}

/** Plan items and diary entries that pointed at the location keep existing, without the link. */
export async function deleteLocation(userId: string, id: string) {
  const location = await Location.findOneAndDelete({ _id: id, user_id: userId });
  if (!location) throw new ApiError(404, NOT_FOUND);
  const linked = { user_id: userId, location_id: location._id };
  await Promise.all([
    Activity.updateMany(linked, { $set: { location_id: null } }),
    DiaryEntry.updateMany(linked, { $set: { location_id: null } }),
  ]);
}
