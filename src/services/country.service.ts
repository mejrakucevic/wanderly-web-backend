import { Country } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { CreateCountry, UpdateCountry } from '../validators/country.validator.js';

const NOT_FOUND = 'Country not found in your list.';
const ALREADY_LISTED = 'This country is already in your list.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

export function listCountries(userId: string) {
  return Country.find({ user_id: userId }).sort({ created_at: -1, _id: 1 });
}

export async function getCountry(userId: string, id: string) {
  const country = await Country.findOne({ _id: id, user_id: userId });
  if (!country) throw new ApiError(404, NOT_FOUND);
  return country;
}

export async function createCountry(userId: string, input: CreateCountry) {
  if (await Country.exists({ user_id: userId, country_code: input.country_code })) throw new ApiError(409, ALREADY_LISTED);
  const visited_at = input.status === 'visited' ? input.visited_at ?? null : null;
  try {
    return await Country.create({ ...input, visited_at, user_id: userId });
  } catch (error) {
    // Same country added twice at once: the unique index rejects the second.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) throw new ApiError(409, ALREADY_LISTED);
    throw error;
  }
}

export async function updateCountry(userId: string, id: string, input: UpdateCountry) {
  // A wishlist country has no visit date.
  const update = input.status === 'wishlist' ? { ...input, visited_at: null } : input;
  const country = await Country.findOneAndUpdate({ _id: id, user_id: userId }, { $set: update }, UPDATE_OPTIONS);
  if (!country) throw new ApiError(404, NOT_FOUND);
  return country;
}

export async function deleteCountry(userId: string, id: string) {
  const { deletedCount } = await Country.deleteOne({ _id: id, user_id: userId });
  if (!deletedCount) throw new ApiError(404, NOT_FOUND);
}
