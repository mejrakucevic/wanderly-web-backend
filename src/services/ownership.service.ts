import { Location, Trip } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';

/** Authorization check: the linked trip must belong to this user. Returns its dates. */
export async function requireOwnedTrip(userId: string, tripId: string) {
  const trip = await Trip.findOne({ _id: tripId, user_id: userId }).select('start_date end_date').lean();
  if (!trip) throw new ApiError(404, 'The linked trip was not found.');
  return trip;
}

/** Authorization check: the linked location must belong to this user. */
export async function requireOwnedLocation(userId: string, locationId: string) {
  if (!(await Location.exists({ _id: locationId, user_id: userId }))) {
    throw new ApiError(404, 'The linked location was not found.');
  }
}
