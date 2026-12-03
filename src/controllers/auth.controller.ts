import type { Request, Response } from 'express';
import * as authService from '../services/auth.service.js';
import type { AuthConfig, AuthResponse } from '../types/api.js';
import * as validator from '../validators/auth.validator.js';

export function createAuthController(config: AuthConfig) {
  return {
    async register(req: Request, res: Response) {
      const credentials = validator.register.parse(req.body);
      res.status(201).json(await authService.register(credentials, config));
    },
    async login(req: Request, res: Response) {
      const credentials = validator.login.parse(req.body);
      res.json(await authService.login(credentials, config));
    },
    async logout(_req: Request, res: AuthResponse) {
      await authService.logout(res.locals);
      res.sendStatus(204);
    },
    me(_req: Request, res: AuthResponse) {
      res.json({ id: res.locals.userId, email: res.locals.email });
    },
  };
}
