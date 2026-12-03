import { Profile } from '../models/index.js';
import type { UpdateProfile } from '../validators/profile.validator.js';

/** The user's profile, or null if it has never been saved. */
export function getProfile(userId: string) {
  return Profile.findById(userId);
}

/** Creates the profile on first save, otherwise changes only the sent fields. */
export function updateProfile(userId: string, input: UpdateProfile) {
  return Profile.findByIdAndUpdate(userId, { $set: input }, {
    upsert: true,
    returnDocument: 'after',
    runValidators: true,
    setDefaultsOnInsert: true,
  });
}
