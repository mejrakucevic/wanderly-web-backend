import { Activity } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { CreateActivity, UpdateActivity } from '../validators/activity.validator.js';
import type { Page } from '../validators/common.validator.js';
import { accessibleTripIds, requireTripRecord, requireTripRole } from './access.service.js';
import { requireOwnedLocation } from './ownership.service.js';

const NOT_FOUND = 'Plan item not found.';
const LINKED_TRIP_NOT_FOUND = 'The linked trip was not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

/** Plan items must fall inside the trip; a stay's end date may not pass the trip's last day. */
function checkWithinTrip(trip: { start_date: string; end_date: string }, start: string, end: string | null | undefined) {
  if (start < trip.start_date || start > trip.end_date) throw new ApiError(400, 'The date must be within the trip dates.');
  if (end && end < start) throw new ApiError(400, 'The end date cannot be before the start date.');
  if (end && end > trip.end_date) throw new ApiError(400, 'The end date must be within the trip dates.');
}

/** Plan items of one trip, or of every trip the user can see. Every member sees the whole plan. */
export async function listActivities(userId: string, { limit, offset }: Page, tripId?: string) {
  if (tripId) await requireTripRole(userId, tripId, 'viewer');
  const filter = tripId ? { trip_id: tripId } : { trip_id: { $in: await accessibleTripIds(userId) } };
  // Items without a start time come first on their day (null sorts before any text).
  return Activity.find(filter).sort({ activity_date: 1, start_time: 1, sort_order: 1, _id: 1 }).skip(offset).limit(limit);
}

export async function getActivity(userId: string, id: string) {
  const { record } = await requireTripRecord(await Activity.findById(id), userId, 'viewer', NOT_FOUND);
  return record;
}

/** Editors and the owner add plan items; `user_id` records who added it. */
export async function createActivity(userId: string, input: CreateActivity) {
  const { trip } = await requireTripRole(userId, input.trip_id, 'editor', LINKED_TRIP_NOT_FOUND);
  checkWithinTrip(trip, input.activity_date, input.end_date);
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  // ai_generated is never accepted from clients; only a future server-side AI endpoint may set it.
  return Activity.create({ ...input, user_id: userId, ai_generated: false });
}

export async function updateActivity(userId: string, id: string, input: UpdateActivity) {
  const { record: existing, trip } = await requireTripRecord(await Activity.findById(id), userId, 'editor', NOT_FOUND);
  if (input.activity_date !== undefined || input.end_date !== undefined) {
    const end = input.end_date !== undefined ? input.end_date : existing.end_date;
    checkWithinTrip(trip, input.activity_date ?? existing.activity_date, end);
  }
  if (input.location_id) await requireOwnedLocation(userId, input.location_id);
  const activity = await Activity.findByIdAndUpdate(id, { $set: input }, UPDATE_OPTIONS);
  if (!activity) throw new ApiError(404, NOT_FOUND);
  return activity;
}

export async function deleteActivity(userId: string, id: string) {
  await requireTripRecord(await Activity.findById(id), userId, 'editor', NOT_FOUND);
  await Activity.deleteOne({ _id: id });
}
