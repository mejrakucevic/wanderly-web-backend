import { Location } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';

/** Authorization check: the linked location must belong to this user (saved places are personal). */
export async function requireOwnedLocation(userId: string, locationId: string) {
  if (!(await Location.exists({ _id: locationId, user_id: userId }))) {
    throw new ApiError(404, 'The linked location was not found.');
  }
}
