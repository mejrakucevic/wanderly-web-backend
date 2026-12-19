import { City, GeocodeCache } from '../models/index.js';
import { countryNameOf } from '../utils/country-names.js';
import type { CityResult } from './geo.service.js';
import { ApiError } from '../utils/api-error.js';
import type { CreateCity, UpdateCity } from '../validators/city.validator.js';

const NOT_FOUND = 'City not found.';

/** My cities, optionally in one country, A–Z. Everyone sees only their own. */
export function listCities(userId: string, country?: string) {
  return City.find({ user_id: userId, ...(country ? { country_code: country } : {}) }).sort({ name: 1, _id: 1 });
}

/**
 * The city as the server's own city search found it (cached for a day). A city must come from that
 * search, and its country, name and position are taken from there, not from the request: so
 * Belgrade can't be put in Hungary.
 */
async function searchedCity(input: CreateCity) {
  const cached = await GeocodeCache.findOne({ _id: /^city\|/, 'results.place_id': input.place_id }).lean();
  const found = (cached?.results as CityResult[] | undefined)?.find((result) => result.place_id === input.place_id);
  if (!found) throw new ApiError(400, 'Choose the city from the search results.');
  if (found.country_code !== input.country_code) {
    throw new ApiError(400, `${found.name} is in ${countryNameOf(found.country_code)}, not in ${countryNameOf(input.country_code)}.`);
  }
  return found;
}

export async function addCity(userId: string, input: CreateCity) {
  const found = await searchedCity(input);
  try {
    return await City.create({
      ...input,
      name: found.name,
      country_code: found.country_code,
      latitude: found.latitude,
      longitude: found.longitude,
      region: found.region ?? null,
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
