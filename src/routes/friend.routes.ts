import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as friends from '../controllers/friend.controller.js';
import type { AuthResponse } from '../types/api.js';

// Friend requests (signed-in users only); at most 30 new requests an hour per person.
const requestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: (_req, res) => (res as AuthResponse).locals.userId,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many friend requests. Try again later.' },
});

const router = Router();
router.get('/', friends.list);
router.post('/requests', requestLimiter, friends.request);
router.post('/requests/:id/accept', friends.accept);
router.delete('/requests/:id', friends.removeRequest);
router.delete('/:userId', friends.unfriend);
export default router;
