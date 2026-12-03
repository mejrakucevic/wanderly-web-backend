import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as shareLink from '../controllers/share-link.controller.js';

/** Routes for visitors without an account. Rate-limited, because they need no token. */
export function publicRoutes() {
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
  });
  const router = Router();
  router.use(limiter);
  router.get('/trips/:token', shareLink.viewPublicTrip);
  return router;
}
