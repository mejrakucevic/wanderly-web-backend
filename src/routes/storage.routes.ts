import express, { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as storage from '../controllers/storage.controller.js';
import type { AuthResponse } from '../types/api.js';

/** Reading files needs only a signed link (images can't send a token); uploading needs sign-in. */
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
  router.get('/:bucket/:owner/:file', storage.download);
  router.post('/:bucket', authenticate, uploads, express.raw({ type: ['image/*', 'application/octet-stream'], limit: '11mb' }), storage.upload);
  return router;
}
