import type { Response } from 'express';

/** Settings for signing and checking our own JWT access tokens. */
export type AuthConfig = { jwtSecret: string; jwtExpiresIn: string };
/** Values the auth middleware stores for the controllers that run after it. */
export type AuthContext = { userId: string; email: string; tokenId: string; tokenExpiresAt: Date };
export type AuthResponse = Response<unknown, AuthContext>;
