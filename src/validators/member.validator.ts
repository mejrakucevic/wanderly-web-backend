import { z } from 'zod';

const memberRole = z.enum(['editor', 'viewer']);

export const updateMember = z.strictObject({ role: memberRole });
export const createInvite = z.strictObject({
  role: memberRole,
  expires_in_days: z.number().int().min(1).max(30).default(7),
  // Leave out for a link anyone in a group chat can use until it expires.
  max_uses: z.number().int().min(1).max(100).nullable().optional(),
});
// 32 random bytes in base64url.
export const inviteToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid invite link.');
export type CreateInvite = z.infer<typeof createInvite>;
