import type { Request } from 'express';
import * as capsules from '../services/capsule.service.js';
import type { AuthResponse } from '../types/api.js';
import { capsuleNote, createCapsule } from '../validators/capsule.validator.js';
import { objectId } from '../validators/common.validator.js';

const ids = (req: Request) => ({ tripId: objectId.parse(req.params.id), capsuleId: objectId.parse(req.params.capsuleId) });

/** GET /api/trips/:id/capsules */
export async function list(req: Request, res: AuthResponse) {
  res.json(await capsules.listCapsules(res.locals.userId, objectId.parse(req.params.id)));
}

/** POST /api/trips/:id/capsules */
export async function create(req: Request, res: AuthResponse) {
  res.status(201).json(await capsules.createCapsule(res.locals.userId, objectId.parse(req.params.id), createCapsule.parse(req.body)));
}

/** POST /api/trips/:id/capsules/:capsuleId/notes */
export async function addNote(req: Request, res: AuthResponse) {
  const { tripId, capsuleId } = ids(req);
  res.status(201).json(await capsules.addNote(res.locals.userId, tripId, capsuleId, capsuleNote.parse(req.body)));
}

/** DELETE /api/trips/:id/capsules/:capsuleId/notes (my message, while sealed) */
export async function removeNote(req: Request, res: AuthResponse) {
  const { tripId, capsuleId } = ids(req);
  await capsules.removeNote(res.locals.userId, tripId, capsuleId);
  res.sendStatus(204);
}

/** DELETE /api/trips/:id/capsules/:capsuleId */
export async function remove(req: Request, res: AuthResponse) {
  const { tripId, capsuleId } = ids(req);
  await capsules.deleteCapsule(res.locals.userId, tripId, capsuleId);
  res.sendStatus(204);
}
