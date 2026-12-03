import { z } from 'zod';
import { SECRET_TOKEN_PATTERN } from '../utils/secret-token.js';
import { NOT_EMPTY_MESSAGE, notEmpty } from './common.validator.js';

const options = {
  // Shown to the owner only, e.g. "Family" or "Instagram bio".
  label: z.string().trim().max(100).nullable().optional(),
  show_plan: z.boolean().optional(),
  // Only diary entries whose author set visibility to "public" are ever shown.
  show_diary: z.boolean().optional(),
};
export const createShareLink = z.strictObject({
  ...options,
  // Leave out for a link that works until it is deleted.
  expires_in_days: z.number().int().min(1).max(365).optional(),
});
export const updateShareLink = z.strictObject(options).refine(notEmpty, NOT_EMPTY_MESSAGE);
export const shareToken = z.string().regex(SECRET_TOKEN_PATTERN, 'Invalid share link.');
export type CreateShareLink = z.infer<typeof createShareLink>;
export type UpdateShareLink = z.infer<typeof updateShareLink>;
