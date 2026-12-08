import type { Request } from 'express';
import * as cityService from '../services/city.service.js';
import type { AuthResponse } from '../types/api.js';
import { cityFilter, createCity, updateCity } from '../validators/city.validator.js';
import { objectId } from '../validators/common.validator.js';

export async function list(req: Request, res: AuthResponse) {
  const { country } = cityFilter.parse(req.query);
  res.json(await cityService.listCities(res.locals.userId, country));
}

export async function create(req: Request, res: AuthResponse) {
  res.status(201).json(await cityService.addCity(res.locals.userId, createCity.parse(req.body)));
}

export async function update(req: Request, res: AuthResponse) {
  res.json(await cityService.updateCity(res.locals.userId, objectId.parse(req.params.id), updateCity.parse(req.body)));
}

export async function remove(req: Request, res: AuthResponse) {
  await cityService.deleteCity(res.locals.userId, objectId.parse(req.params.id));
  res.sendStatus(204);
}
