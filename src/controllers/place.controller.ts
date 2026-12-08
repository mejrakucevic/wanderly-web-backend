import type { Request } from 'express';
import { searchCities, searchPlaces } from '../services/geo.service.js';
import type { AuthResponse } from '../types/api.js';
import { citySearch } from '../validators/city.validator.js';
import { placeSearch } from '../validators/place.validator.js';

/** Cities and towns, like the app: /api/places/search?q=Mostar&country=BA&lat=43.86&lon=18.41 */
export async function search(req: Request, res: AuthResponse) {
  res.json(await searchCities(citySearch.parse(req.query)));
}

/** Any place for a plan item or diary pin (hotels, museums…): /api/places/lookup?q=Hotel%20Alfama&lat=38.7&lng=-9.1 */
export async function lookup(req: Request, res: AuthResponse) {
  res.json(await searchPlaces(placeSearch.parse(req.query)));
}
