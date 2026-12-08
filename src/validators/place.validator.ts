import { z } from 'zod';

export const placeSearch = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters.').max(200),
  // Optional point to rank nearby results first, e.g. the trip destination or the map center.
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(10).default(6),
  // "1" when the user pressed Enter: then the slower backup search may be used (see geo.service).
  submit: z.enum(['1', 'true']).optional().transform(Boolean),
}).refine((value) => (value.lat === undefined) === (value.lng === undefined), { message: 'Send both lat and lng, or neither.', path: ['lat'] });
export type PlaceSearch = z.infer<typeof placeSearch>;
