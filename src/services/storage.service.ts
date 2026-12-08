import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { ApiError } from '../utils/api-error.js';

/**
 * Private file storage in MongoDB GridFS, organised like Supabase Storage in the mobile app:
 * buckets with paths "<owner id>/<file>". Nothing is public: files are read through short-lived
 * signed links (`signedUrl`), which an <img> tag can load without a token.
 */
export type BucketName = 'avatars' | 'trip-photos';
type BucketRules = { maxBytes: number };
export const BUCKETS: Record<BucketName, BucketRules> = {
  avatars: { maxBytes: 5 * 1024 * 1024 },
  // Trip covers and diary photos, at "<trip id>/<user id>/<file>" (same layout as the app).
  'trip-photos': { maxBytes: 10 * 1024 * 1024 },
};

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export type ImageType = keyof typeof TYPES;
const FILE_NAME = /^[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$/;
const SIGNED_LINK_SECONDS = 60 * 60;

let signingKey: Buffer | null = null;
/** Called once by createApp: signed links use a key derived from the JWT secret. */
export function configureStorage(jwtSecret: string) {
  signingKey = createHmac('sha256', jwtSecret).update('wanderly-storage-links').digest();
}

const bucket = (name: BucketName) => {
  if (!mongoose.connection.db) throw new ApiError(503, 'The database is temporarily unavailable.');
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: name });
};

/** The real type from the first bytes, so a renamed file can't pretend to be an image. */
export function sniffImageType(data: Buffer): ImageType | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** "<owner>/<file>" where the owner folder is this user and the file name is plain. */
export function isOwnPath(path: string, ownerId: string) {
  const [folder, file, ...rest] = path.split('/');
  return folder === ownerId && Boolean(file) && rest.length === 0 && FILE_NAME.test(file);
}

/** "<trip id>/<user id>/<file>": a photo directly in this user's own folder of this trip. */
export function isTripPhotoPath(path: string, tripId: string, userId: string) {
  const [trip, user, file, ...rest] = path.split('/');
  return trip === tripId && user === userId && Boolean(file) && rest.length === 0 && FILE_NAME.test(file);
}

/** Who uploaded a file, from its path: avatars "<user>/<file>", trip photos "<trip>/<user>/<file>". */
export function uploaderOf(name: BucketName, path: string) {
  const parts = path.split('/');
  return name === 'avatars' ? parts[0] : parts[1];
}

/**
 * Stores an image in the uploader's folder and returns its path. `tripId` puts it in the trip's
 * folder (trip photos); the caller checks that the uploader is in that trip.
 */
export async function saveImage(name: BucketName, ownerId: string, data: Buffer, tripId?: string) {
  if (!data.length) throw new ApiError(400, 'Choose a photo to upload.');
  if (data.length > BUCKETS[name].maxBytes) throw new ApiError(413, `The photo is too large (at most ${BUCKETS[name].maxBytes / 1024 / 1024} MB).`);
  const type = sniffImageType(data);
  if (!type) throw new ApiError(415, 'Use a JPEG, PNG or WebP photo.');
  const folder = tripId ? `${tripId}/${ownerId}` : ownerId;
  const path = `${folder}/${randomBytes(12).toString('hex')}.${TYPES[type]}`;
  await new Promise<void>((resolve, reject) => {
    const upload = bucket(name).openUploadStream(path, { metadata: { owner: ownerId, trip: tripId ?? null, contentType: type } });
    upload.once('finish', () => resolve());
    upload.once('error', reject);
    upload.end(data);
  });
  return path;
}

export async function fileExists(name: BucketName, path: string) {
  return (await bucket(name).find({ filename: path }).limit(1).toArray()).length > 0;
}

/** Deletes a file if it is there (deleting twice is fine). */
/**
 * Deletes the files matching `filter`. A file that is already gone (e.g. two clean-ups of the same
 * file running at once) is not an error.
 */
async function deleteWhere(name: BucketName, filter: Record<string, string>) {
  const files = await bucket(name).find(filter).toArray();
  await Promise.all(files.map((file) => bucket(name).delete(file._id).catch((error: Error) => {
    if (!/File not found/i.test(error.message)) throw error;
  })));
}

export async function deleteFile(name: BucketName, path: string | null | undefined) {
  if (path) await deleteWhere(name, { filename: path });
}

/** Deletes every file of a trip (trip deletion). */
export async function deleteTripFiles(tripId: string) {
  await deleteWhere('trip-photos', { 'metadata.trip': tripId });
}

/** Deletes every file a user uploaded to a bucket (account deletion). */
export async function deleteFolder(name: BucketName, ownerId: string) {
  await deleteWhere(name, { 'metadata.owner': ownerId });
}

function signature(name: string, path: string, expires: number) {
  if (!signingKey) throw new Error('Storage is not configured.');
  return createHmac('sha256', signingKey).update(`${name}\n${path}\n${expires}`).digest('base64url');
}

/**
 * A link that works for about an hour. Expiry is rounded to the next whole hour, so the same
 * photo keeps the same link for a while and the browser can cache it.
 */
export function signedUrl(name: BucketName, path: string | null | undefined) {
  if (!path) return null;
  const expires = Math.ceil(Date.now() / 1000 / SIGNED_LINK_SECONDS) * SIGNED_LINK_SECONDS + SIGNED_LINK_SECONDS;
  return `/api/storage/${name}/${path}?expires=${expires}&signature=${signature(name, path, expires)}`;
}

export function checkSignature(name: string, path: string, expires: number, given: string) {
  if (!Number.isInteger(expires) || expires * 1000 < Date.now()) return false;
  const expected = Buffer.from(signature(name, path, expires));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Opens a file for streaming, with its type and size; null when it does not exist. */
export async function openFile(name: BucketName, path: string) {
  const [file] = await bucket(name).find({ filename: path }).limit(1).toArray();
  if (!file) return null;
  return { stream: bucket(name).openDownloadStream(file._id), type: String(file.metadata?.contentType ?? 'application/octet-stream'), size: file.length };
}
