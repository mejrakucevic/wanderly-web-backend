import type { Request } from 'express';
import * as social from '../services/social.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId } from '../validators/common.validator.js';
import { feedQuery, peopleQuery } from '../validators/social.validator.js';

/** GET /api/feed?limit=20&before=…&author=… */
export async function feed(req: Request, res: AuthResponse) {
  res.json(await social.feed(res.locals.userId, feedQuery.parse(req.query)));
}

/** GET /api/people?q=ana */
export async function search(req: Request, res: AuthResponse) {
  res.json(await social.searchPeople(peopleQuery.parse(req.query).q));
}

/** GET /api/people/:id */
export async function person(req: Request, res: AuthResponse) {
  res.json(await social.getPerson(res.locals.userId, objectId.parse(req.params.id)));
}
