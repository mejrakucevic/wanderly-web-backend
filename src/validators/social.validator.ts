import { z } from 'zod';
import { objectId } from './common.validator.js';

export const feedQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // Older posts: the posted_at of the last post already shown.
  before: z.iso.datetime({ offset: true }).optional(),
  // Only this person's posts (their profile page).
  author: objectId.optional(),
});
export const peopleQuery = z.strictObject({ q: z.string().trim().min(2, 'Type at least 2 characters.').max(50) });
export type FeedQuery = z.infer<typeof feedQuery>;
