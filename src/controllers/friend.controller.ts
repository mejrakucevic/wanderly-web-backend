import type { Request } from 'express';
import { z } from 'zod';
import * as friends from '../services/friend.service.js';
import { canOpenProfile } from '../services/social.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId } from '../validators/common.validator.js';

const newRequest = z.strictObject({ user_id: objectId });

/** GET /api/friends: friends, requests I got, requests I sent. */
export async function list(_req: Request, res: AuthResponse) {
  res.json(await friends.listFriends(res.locals.userId));
}

/** POST /api/friends/requests { user_id } */
export async function request(req: Request, res: AuthResponse) {
  const { user_id } = newRequest.parse(req.body);
  res.status(201).json(await friends.sendRequest(res.locals.userId, user_id, canOpenProfile));
}

/** POST /api/friends/requests/:id/accept */
export async function accept(req: Request, res: AuthResponse) {
  res.json(await friends.acceptRequest(res.locals.userId, objectId.parse(req.params.id)));
}

/** DELETE /api/friends/requests/:id (decline or cancel) */
export async function removeRequest(req: Request, res: AuthResponse) {
  await friends.removeRequest(res.locals.userId, objectId.parse(req.params.id));
  res.sendStatus(204);
}

/** DELETE /api/friends/:userId (unfriend) */
export async function unfriend(req: Request, res: AuthResponse) {
  await friends.unfriend(res.locals.userId, objectId.parse(req.params.userId));
  res.sendStatus(204);
}
