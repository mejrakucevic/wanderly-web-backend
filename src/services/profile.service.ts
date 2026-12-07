import { Profile } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { UpdateProfile } from '../validators/profile.validator.js';
import { deleteFile, fileExists, isOwnPath, signedUrl } from './storage.service.js';

type ProfileDoc = InstanceType<typeof Profile>;

/** API shape: the stored profile plus a short-lived link to the photo (like the app's signed URL). */
const present = (profile: ProfileDoc | null) => (profile ? { ...profile.toJSON(), avatar_url: signedUrl('avatars', profile.avatar_path) } : null);

/** The user's profile, or null if it has never been saved. */
export async function getProfile(userId: string) {
  return present(await Profile.findById(userId));
}

/**
 * Creates the profile on first save, otherwise changes only the sent fields. A new avatar_path
 * must be a photo the user uploaded to their own folder; the photo it replaces is deleted.
 */
export async function updateProfile(userId: string, input: UpdateProfile) {
  if (input.avatar_path) {
    if (!isOwnPath(input.avatar_path, userId) || !(await fileExists('avatars', input.avatar_path))) {
      throw new ApiError(400, 'The profile photo must be a file in your own avatars folder.');
    }
  }
  const before = input.avatar_path !== undefined ? await Profile.findById(userId).select('avatar_path').lean() : null;
  const profile = await Profile.findByIdAndUpdate(userId, { $set: input }, {
    upsert: true,
    returnDocument: 'after',
    runValidators: true,
    setDefaultsOnInsert: true,
  });
  if (before?.avatar_path && before.avatar_path !== profile?.avatar_path) await deleteFile('avatars', before.avatar_path);
  return present(profile);
}
