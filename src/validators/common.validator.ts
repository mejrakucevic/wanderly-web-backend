import { z } from 'zod';

// MongoDB ObjectId: 24 hexadecimal characters.
export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Use a valid ID.');
export const title = z.string().trim().min(1).max(150);
export const date = z.iso.date();
export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export const tripFilter = z.object({ trip_id: objectId.optional() });
export const notEmpty = (value: object) => Object.keys(value).length > 0;
export const NOT_EMPTY_MESSAGE = 'Provide at least one field.';
export type Page = z.infer<typeof pagination>;

// A pinned place (see models/place.schema.ts). null removes the pin.
export const place = z.strictObject({
  name: z.string().trim().min(1).max(200),
  address: z.string().trim().max(300).nullable().optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  country_code: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
  provider_id: z.string().max(100).nullable().optional(),
});
