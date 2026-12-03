import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createAuthController } from '../controllers/auth.controller.js';
import type { AuthConfig } from '../types/api.js';

/** Register and login are public; the other account routes need the signed-in user's token. */
export function authRoutes(config: AuthConfig, authenticate: RequestHandler) {
  const controller = createAuthController(config);
  // Slows down password guessing: at most 20 password attempts per IP per 15 minutes.
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again later.' },
  });
  const router = Router();
  router.post('/register', limiter, controller.register);
  router.post('/login', limiter, controller.login);
  router.post('/logout', authenticate, controller.logout);
  router.patch('/password', limiter, authenticate, controller.changePassword);
  router.delete('/account', limiter, authenticate, controller.deleteAccount);
  return router;
}
