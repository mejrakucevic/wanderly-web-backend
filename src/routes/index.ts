import { Router } from 'express';
import { createAuthController } from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import type { AuthConfig } from '../types/api.js';
import activityRoutes from './activity.routes.js';
import { authRoutes } from './auth.routes.js';
import countryRoutes from './country.routes.js';
import diaryRoutes from './diary.routes.js';
import expenseRoutes from './expense.routes.js';
import profileRoutes from './profile.routes.js';
import tripRoutes from './trip.routes.js';

/** Connects all /api routes. Everything after requireAuth needs a valid token. */
export function apiRoutes(config: AuthConfig) {
  const authenticate = requireAuth(config);
  const router = Router();

  router.use('/auth', authRoutes(config, authenticate));

  router.use(authenticate);
  router.get('/me', createAuthController(config).me);
  router.use('/trips', tripRoutes);
  router.use('/diary-entries', diaryRoutes);
  router.use('/activities', activityRoutes);
  router.use('/expenses', expenseRoutes);
  router.use('/countries', countryRoutes);
  router.use('/profile', profileRoutes);
  return router;
}
