import type { Request, Response } from 'express';
import * as shareLinkService from '../services/share-link.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId } from '../validators/common.validator.js';
import { createShareLink, shareToken, updateShareLink } from '../validators/share-link.validator.js';

export async function create(req: Request, res: AuthResponse) {
  const input = createShareLink.parse(req.body);
  res.status(201).json(await shareLinkService.createShareLink(res.locals.userId, objectId.parse(req.params.id), input));
}

export async function list(req: Request, res: AuthResponse) {
  res.json(await shareLinkService.listShareLinks(res.locals.userId, objectId.parse(req.params.id)));
}

export async function update(req: Request, res: AuthResponse) {
  const input = updateShareLink.parse(req.body);
  res.json(await shareLinkService.updateShareLink(res.locals.userId, objectId.parse(req.params.id), objectId.parse(req.params.linkId), input));
}

export async function remove(req: Request, res: AuthResponse) {
  await shareLinkService.deleteShareLink(res.locals.userId, objectId.parse(req.params.id), objectId.parse(req.params.linkId));
  res.sendStatus(204);
}

/** Public: no sign-in. Not cached, not indexed by search engines, and the link is not leaked to other sites. */
export async function viewPublicTrip(req: Request, res: Response) {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
  res.json(await shareLinkService.getPublicTrip(shareToken.parse(req.params.token)));
}
