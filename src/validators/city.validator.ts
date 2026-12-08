import { z } from 'zod';
import { date, NOT_EMPTY_MESSAGE, notEmpty } from './common.validator.js';

const countryCode = z.string().regex(/^[A-Z]{2}$/, 'Use a 2-letter ISO country code, e.g. BA.');
const status = z.enum(['visited', 'wishlist']);

/** A city picked from GET /api/places/search (same rules as the app). */
export const createCity = z.strictObject({
  place_id: z.string().regex(/^[NWR][0-9]{1,15}$/, 'Use a place_id from the place search.'),
  name: z.string().trim().min(1).max(120),
  country_code: countryCode,
  region: z.string().trim().max(120).nullable().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  status: status.default('visited'),
  visited_at: date.nullable().optional(),
});
export const updateCity = z.strictObject({
  status: status.optional(),
  visited_at: date.nullable().optional(),
}).refine(notEmpty, NOT_EMPTY_MESSAGE);
export const cityFilter = z.object({ country: countryCode.optional() });

/** City search: cities and towns only, optionally in one country and ranked near a point. */
export const citySearch = z.object({
  q: z.string().trim().min(2).max(100),
  country: countryCode.optional(),
  // e.g. the country's capital, so nearby places come first
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  // "1" when the user pressed Enter: then the slower backup search may be used (see geo.service).
  submit: z.enum(['1', 'true']).optional().transform(Boolean),
});

export type CreateCity = z.infer<typeof createCity>;
export type UpdateCity = z.infer<typeof updateCity>;
export type CitySearch = z.infer<typeof citySearch>;
