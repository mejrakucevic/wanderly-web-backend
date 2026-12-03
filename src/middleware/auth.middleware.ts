import type { NextFunction, Request, RequestHandler } from 'express';
import { verifyAccessToken } from '../services/auth.service.js';
import type { AuthConfig, AuthResponse } from '../types/api.js';
import { ApiError } from '../utils/api-error.js';

/** Checks the Bearer JWT and stores the verified user for the controllers. */
export function requireAuth(config: AuthConfig): RequestHandler {
  const handler = async (req: Request, res: AuthResponse, next: NextFunction) => {
    const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? '');
    if (!match) throw new ApiError(401, 'Sign in to access this resource.');
    Object.assign(res.locals, await verifyAccessToken(match[1], config));
    next();
  };
  return handler as unknown as RequestHandler;
}
