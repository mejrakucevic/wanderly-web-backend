import { z } from 'zod';
import { date, NOT_EMPTY_MESSAGE, notEmpty } from './common.validator.js';

// A saved place on the map: somewhere visited or on the wishlist.
const locationFields = {
  name: z.string().trim().min(1).max(200),
  city: z.string().trim().max(150).nullable().optional(),
  country: z.string().trim().max(150).nullable().optional(),
  country_code: z.string().regex(/^[A-Z]{2}$/, 'Use a 2-letter ISO country code, e.g. BA.').nullable().optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  status: z.enum(['visited', 'wishlist']).optional(),
  visited_at: date.nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
};
export const createLocation = z.strictObject(locationFields);
export const updateLocation = z.strictObject(locationFields).partial().refine(notEmpty, NOT_EMPTY_MESSAGE);
export const locationFilter = z.object({ status: z.enum(['visited', 'wishlist']).optional() });
export type CreateLocation = z.infer<typeof createLocation>;
export type UpdateLocation = z.infer<typeof updateLocation>;
