import type { Request, Response } from 'express';
import { z } from 'zod';
import { BUCKETS, checkSignature, openFile, saveImage, type BucketName } from '../services/storage.service.js';
import type { AuthResponse } from '../types/api.js';
import { ApiError } from '../utils/api-error.js';

const bucketName = z.enum(Object.keys(BUCKETS) as [BucketName, ...BucketName[]]);
const signedQuery = z.object({ expires: z.coerce.number().int(), signature: z.string().min(10).max(100) });

/** POST /api/storage/avatars with the image as the body (Content-Type image/jpeg, png or webp). */
export async function upload(req: Request, res: AuthResponse) {
  const name = bucketName.parse(req.params.bucket);
  if (!Buffer.isBuffer(req.body)) throw new ApiError(415, 'Send the photo itself as the body, with Content-Type image/jpeg, image/png or image/webp.');
  res.status(201).json({ path: await saveImage(name, res.locals.userId, req.body) });
}

/** GET /api/storage/:bucket/:owner/:file?expires=&signature= — only with a valid signed link. */
export async function download(req: Request, res: Response) {
  const name = bucketName.parse(req.params.bucket);
  const path = `${req.params.owner}/${req.params.file}`;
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
