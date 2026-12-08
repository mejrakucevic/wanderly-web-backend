import { City } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { CreateCity, UpdateCity } from '../validators/city.validator.js';

const NOT_FOUND = 'City not found.';

/** My cities, optionally in one country, A–Z. Everyone sees only their own. */
export function listCities(userId: string, country?: string) {
  return City.find({ user_id: userId, ...(country ? { country_code: country } : {}) }).sort({ name: 1, _id: 1 });
}

export async function addCity(userId: string, input: CreateCity) {
  try {
    return await City.create({
      ...input,
      region: input.region ?? null,
      // A city on the wishlist has no visit date.
      visited_at: input.status === 'wishlist' ? null : input.visited_at ?? null,
      user_id: userId,
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new ApiError(409, 'This city is already on your list.');
    throw error;
  }
}

export async function updateCity(userId: string, id: string, input: UpdateCity) {
  const changes = input.status === 'wishlist' ? { ...input, visited_at: null } : input;
  const city = await City.findOneAndUpdate({ _id: id, user_id: userId }, { $set: changes }, { returnDocument: 'after', runValidators: true });
  if (!city) throw new ApiError(404, NOT_FOUND);
  return city;
}

export async function deleteCity(userId: string, id: string) {
  const { deletedCount } = await City.deleteOne({ _id: id, user_id: userId });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
}
