import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as ai from '../controllers/ai.controller.js';
import { createAuthController } from '../controllers/auth.controller.js';
import * as balance from '../controllers/balance.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import type { AuthConfig, AuthResponse } from '../types/api.js';
import activityRoutes from './activity.routes.js';
import cityRoutes from './city.routes.js';
import checklistRoutes from './checklist.routes.js';
import * as checklist from '../controllers/checklist.controller.js';
import { authRoutes } from './auth.routes.js';
import countryRoutes from './country.routes.js';
import diaryRoutes from './diary.routes.js';
import expenseRoutes from './expense.routes.js';
import exploreRoutes from './explore.routes.js';
import inviteRoutes from './invite.routes.js';
import locationRoutes from './location.routes.js';
import placeRoutes from './place.routes.js';
import profileRoutes from './profile.routes.js';
import { publicRoutes } from './public.routes.js';
import { feedRoutes, peopleRoutes } from './social.routes.js';
import friendRoutes from './friend.routes.js';
import { storageRoutes } from './storage.routes.js';
import tripRoutes from './trip.routes.js';

/** Connects all /api routes. Everything after requireAuth needs a valid token. */
export function apiRoutes(config: AuthConfig) {
  const authenticate = requireAuth(config);
  const router = Router();

  router.use('/auth', authRoutes(config, authenticate));
  router.use('/public', publicRoutes()); // share links: no sign-in
  router.use('/storage', storageRoutes(authenticate)); // files: signed links to read, sign-in to upload

  router.use(authenticate);
  const account = createAuthController(config);
  router.get('/me', account.me);
  router.get('/me/export', account.exportData);
  // AI planner and chat (Google Gemini, free tier): 10 requests a minute per user.
  const aiLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    keyGenerator: (_req, res) => (res as AuthResponse).locals.userId,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many AI requests. Wait a minute and try again.' },
  });
  router.post('/trips/:id/ai/plan', aiLimit, ai.plan);
  router.post('/trips/:id/ai/chat', aiLimit, ai.chat);
  router.use('/trips', tripRoutes);
  router.use('/diary-entries', diaryRoutes);
  router.use('/activities', activityRoutes);
  router.use('/expenses', expenseRoutes);
  router.use('/countries', countryRoutes);
  router.use('/locations', locationRoutes);
  router.use('/places', placeRoutes);
  router.use('/cities', cityRoutes);
  router.use('/explore', exploreRoutes);
  router.use('/invites', inviteRoutes);
  router.use('/checklists', checklistRoutes);
  router.get('/checklist-templates', checklist.templates);
  router.get('/currencies/rate', balance.rate);
  router.use('/profile', profileRoutes);
  router.use('/feed', feedRoutes);
  router.use('/people', peopleRoutes);
  router.use('/friends', friendRoutes);
  return router;
}
