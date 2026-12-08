import type { Types } from 'mongoose';
import { Trip, TripMember } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { signedUrl } from './storage.service.js';

/**
 * Trip access rules, used by every service that touches trip data:
 * - owner (trips.user_id): everything, including members, invites and deleting the trip
 * - editor: read, and create/change/delete plan items and expenses
 * - viewer: read only (plus their own diary entries)
 * Someone who is not a member gets 404, so they cannot even learn that the trip exists.
 */
export type TripRole = 'owner' | 'editor' | 'viewer';

const RANK: Record<TripRole, number> = { viewer: 1, editor: 2, owner: 3 };
const FORBIDDEN = 'Your role in this trip does not allow this action.';

/** The trip and the user's role in it, or null when the user has no access. */
export async function getTripAccess(userId: string, tripId: string) {
  const trip = await Trip.findById(tripId);
  if (!trip) return null;
  if (String(trip.user_id) === userId) return { trip, role: 'owner' as TripRole };
  const member = await TripMember.findOne({ trip_id: trip._id, user_id: userId }).lean();
  return member ? { trip, role: member.role as TripRole } : null;
}

/** Throws 404 for non-members and 403 for members whose role is too low. */
export async function requireTripRole(userId: string, tripId: string, minimum: TripRole, notFound = 'Trip not found.') {
  const access = await getTripAccess(userId, tripId);
  if (!access) throw new ApiError(404, notFound);
  if (RANK[access.role] < RANK[minimum]) throw new ApiError(403, FORBIDDEN);
  return access;
}

/** Same check for a record that belongs to a trip (plan item, expense). */
export async function requireTripRecord<T extends { trip_id: unknown } | null>(found: T, userId: string, minimum: TripRole, notFound: string) {
  if (!found) throw new ApiError(404, notFound);
  const record = found as NonNullable<T>;
  const access = await getTripAccess(userId, String(record.trip_id));
  if (!access) throw new ApiError(404, notFound);
  if (RANK[access.role] < RANK[minimum]) throw new ApiError(403, FORBIDDEN);
  return { record, ...access };
}

/** IDs of every trip the user owns or is a member of. */
export async function accessibleTripIds(userId: string) {
  const [owned, shared] = await Promise.all([
    Trip.find({ user_id: userId }).distinct('_id'),
    TripMember.find({ user_id: userId }).distinct('trip_id'),
  ]);
  return [...owned, ...shared];
}

/** User IDs of everyone currently in the trip: the owner and all members. */
export async function tripParticipantIds(trip: { _id: Types.ObjectId; user_id: unknown }) {
  const members = await TripMember.find({ trip_id: trip._id }).distinct('user_id');
  return [String(trip.user_id), ...members.map(String)];
}

/**
 * API shape of a trip: the stored fields, the caller's role (so the site knows which buttons to
 * show) and a short-lived link to the cover photo. Everyone in the trip may see the cover.
 */
export function withRole(trip: { toJSON(): object; cover_image_path?: string | null }, role: TripRole) {
  const cover = trip.cover_image_path && trip.cover_image_path.split('/').length === 3 ? signedUrl('trip-photos', trip.cover_image_path) : null;
  return { ...trip.toJSON(), role, cover_url: cover };
}
