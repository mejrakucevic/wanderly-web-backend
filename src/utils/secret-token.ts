import { createHash, randomBytes } from 'node:crypto';

/**
 * Secret link tokens (invites, public share links): 32 random bytes as base64url (43 characters).
 * Only the SHA-256 hash goes into the database, so a database leak does not reveal working links.
 */
export const createSecretToken = () => randomBytes(32).toString('base64url');
export const hashSecretToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const SECRET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
