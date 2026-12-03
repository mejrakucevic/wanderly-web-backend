import type { Request } from 'express';
import * as locationService from '../services/location.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId, pagination } from '../validators/common.validator.js';
import { createLocation, locationFilter, updateLocation } from '../validators/location.validator.js';

export async function list(req: Request, res: AuthResponse) {
  const page = pagination.parse(req.query);
  const { status } = locationFilter.parse(req.query);
  res.json(await locationService.listLocations(res.locals.userId, page, status));
}

export async function getOne(req: Request, res: AuthResponse) {
  const id = objectId.parse(req.params.id);
  res.json(await locationService.getLocation(res.locals.userId, id));
}

export async function create(req: Request, res: AuthResponse) {
  const input = createLocation.parse(req.body);
  res.status(201).json(await locationService.createLocation(res.locals.userId, input));
}

export async function update(req: Request, res: AuthResponse) {
  const id = objectId.parse(req.params.id);
  const input = updateLocation.parse(req.body);
  res.json(await locationService.updateLocation(res.locals.userId, id, input));
}

export async function remove(req: Request, res: AuthResponse) {
  const id = objectId.parse(req.params.id);
  await locationService.deleteLocation(res.locals.userId, id);
  res.sendStatus(204);
}
