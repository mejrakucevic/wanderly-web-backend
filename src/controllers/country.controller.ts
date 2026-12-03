import type { Request } from 'express';
import * as countryService from '../services/country.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId } from '../validators/common.validator.js';
import { createCountry, updateCountry } from '../validators/country.validator.js';

export async function list(_req: Request, res: AuthResponse) {
  res.json(await countryService.listCountries(res.locals.userId));
}

export async function getOne(req: Request, res: AuthResponse) {
  const id = objectId.parse(req.params.id);
  res.json(await countryService.getCountry(res.locals.userId, id));
}

export async function create(req: Request, res: AuthResponse) {
  const input = createCountry.parse(req.body);
  res.status(201).json(await countryService.createCountry(res.locals.userId, input));
}

export async function update(req: Request, res: AuthResponse) {
  const id = objectId.parse(req.params.id);
  const input = updateCountry.parse(req.body);
  res.json(await countryService.updateCountry(res.locals.userId, id, input));
}

export async function remove(req: Request, res: AuthResponse) {
  const id = objectId.parse(req.params.id);
  await countryService.deleteCountry(res.locals.userId, id);
  res.sendStatus(204);
}
