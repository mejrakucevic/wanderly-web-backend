import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as place from '../controllers/place.controller.js';
import type { AuthResponse } from '../types/api.js';

// The free geocoder asks for fair use, so each user gets a modest number of searches.
const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  keyGenerator: (_req, res) => (res as AuthResponse).locals.userId,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many place searches. Wait a moment and try again.' },
});

const router = Router();
router.get('/search', limiter, place.search); // cities and towns (same as the app)
router.get('/lookup', limiter, place.lookup); // any place, for plan items and diary entries
export default router;
