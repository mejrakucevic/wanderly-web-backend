import type { Request, Response } from 'express';
import { z } from 'zod';
import { CapsuleNote, DiaryPhoto, Trip } from '../models/index.js';
import { requireTripRole } from '../services/access.service.js';
import { BUCKETS, checkSignature, deleteFile, fileExists, openFile, saveImage, uploaderOf, type BucketName } from '../services/storage.service.js';
import type { AuthResponse } from '../types/api.js';
import { ApiError } from '../utils/api-error.js';
import { objectId } from '../validators/common.validator.js';

const bucketName = z.enum(Object.keys(BUCKETS) as [BucketName, ...BucketName[]]);
const signedQuery = z.object({ expires: z.coerce.number().int(), signature: z.string().min(10).max(100) });
const tripQuery = z.object({ trip_id: objectId });
/** "a/b" or "a/b/c" from the route's path segments. */
const pathOf = (req: Request) => [req.params.a, req.params.b, req.params.c].filter(Boolean).join('/');

/**
 * POST /api/storage/avatars, or /api/storage/trip-photos?trip_id=…, with the image as the body
 * (Content-Type image/jpeg, png or webp). Trip photos go only into your folder of a trip you are in.
 */
export async function upload(req: Request, res: AuthResponse) {
  const name = bucketName.parse(req.params.bucket);
  if (!Buffer.isBuffer(req.body)) throw new ApiError(415, 'Send the photo itself as the body, with Content-Type image/jpeg, image/png or image/webp.');
  let tripId: string | undefined;
  if (name === 'trip-photos') {
    tripId = tripQuery.parse(req.query).trip_id;
    await requireTripRole(res.locals.userId, tripId, 'viewer');
  }
  res.status(201).json({ path: await saveImage(name, res.locals.userId, req.body, tripId) });
}

/** GET /api/storage/:bucket/<path>?expires=&signature= — only with a valid signed link. */
export async function download(req: Request, res: Response) {
  const name = bucketName.parse(req.params.bucket);
  const path = pathOf(req);
  const query = signedQuery.safeParse(req.query);
  if (!query.success || !checkSignature(name, path, query.data.expires, query.data.signature)) throw new ApiError(403, 'This link is invalid or has expired.');
  const file = await openFile(name, path);
  if (!file) throw new ApiError(404, 'File not found.');
  res.set({
    'Content-Type': file.type,
    'Content-Length': String(file.size),
    'Cache-Control': `private, max-age=${Math.max(0, query.data.expires - Math.floor(Date.now() / 1000))}`,
    'Cross-Origin-Resource-Policy': 'cross-origin', // the site may load it from another origin
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  file.stream.on('error', () => res.destroy());
  file.stream.pipe(res);
}

/**
 * DELETE /api/storage/:bucket/<path> — the uploader removes their own file, e.g. a photo picked
 * but not saved. A file still used as a cover, diary photo or avatar can't be removed this way.
 */
export async function remove(req: Request, res: AuthResponse) {
  const name = bucketName.parse(req.params.bucket);
  const path = pathOf(req);
  if (uploaderOf(name, path) !== res.locals.userId || !(await fileExists(name, path))) throw new ApiError(404, 'File not found.');
  const inUse = name === 'trip-photos'
    ? await Trip.exists({ cover_image_path: path }) || await DiaryPhoto.exists({ storage_path: path }) || await CapsuleNote.exists({ photo_path: path })
    : null;
  if (inUse) throw new ApiError(409, 'This photo is still in use. Remove it from the trip, entry or time capsule first.');
  await deleteFile(name, path);
  res.sendStatus(204);
}
