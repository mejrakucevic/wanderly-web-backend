import type { Request } from 'express';
import { searchPlaces } from '../services/geo.service.js';
import type { AuthResponse } from '../types/api.js';
import { placeSearch } from '../validators/place.validator.js';

/** Search-as-you-type for the place field, e.g. /api/places/search?q=Hotel%20Alfama&lat=38.7&lng=-9.1 */
export async function search(req: Request, res: AuthResponse) {
  res.json(await searchPlaces(placeSearch.parse(req.query)));
}
