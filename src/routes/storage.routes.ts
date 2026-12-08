import express, { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as storage from '../controllers/storage.controller.js';
import type { AuthResponse } from '../types/api.js';

/** Reading files needs only a signed link (images can't send a token); uploading and deleting need sign-in. */
export function storageRoutes(authenticate: RequestHandler) {
  const router = Router();
  const uploads = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 60,
    keyGenerator: (_req, res) => (res as AuthResponse).locals.userId,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many uploads. Please try again later.' },
  });
  // Avatars: <user>/<file>. Trip photos: <trip>/<user>/<file>.
  router.get('/:bucket/:a/:b', storage.download);
  router.get('/:bucket/:a/:b/:c', storage.download);
  router.delete('/:bucket/:a/:b', authenticate, storage.remove);
  router.delete('/:bucket/:a/:b/:c', authenticate, storage.remove);
  router.post('/:bucket', authenticate, uploads, express.raw({ type: ['image/*', 'application/octet-stream'], limit: '11mb' }), storage.upload);
  return router;
}
