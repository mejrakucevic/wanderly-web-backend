import type { Request, Response } from 'express';
import * as authService from '../services/auth.service.js';
import { exportUserData } from '../services/export.service.js';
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
    async changePassword(req: Request, res: AuthResponse) {
      const input = validator.changePassword.parse(req.body);
      res.json(await authService.changePassword(res.locals.userId, input.current_password, input.new_password, config));
    },
    async deleteAccount(req: Request, res: AuthResponse) {
      const { password } = validator.deleteAccount.parse(req.body);
      await authService.deleteAccount(res.locals.userId, password);
      res.sendStatus(204);
    },
    me(_req: Request, res: AuthResponse) {
      res.json({ id: res.locals.userId, email: res.locals.email });
    },
    async exportData(_req: Request, res: AuthResponse) {
      const date = new Date().toISOString().slice(0, 10);
      res.attachment(`wanderly-export-${date}.json`);
      res.json(await exportUserData(res.locals.userId));
    },
  };
}
