import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as social from '../controllers/social.controller.js';
import type { AuthResponse } from '../types/api.js';

// The Wanderly feed and people search (signed-in users only).
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (_req, res) => (res as AuthResponse).locals.userId,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many searches. Wait a moment and try again.' },
});

export const feedRoutes = Router().get('/', social.feed);
export const peopleRoutes = Router().get('/', searchLimiter, social.search).get('/:id', social.person);
