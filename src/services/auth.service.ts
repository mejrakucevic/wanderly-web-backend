import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { deleteCapsuleRows, deleteNotesOf } from './capsule.service.js';
import { forgetFriendships } from './friend.service.js';
import { Activity, Checklist, City, Country, DiaryEntry, Expense, Location, Profile, RevokedToken, ShareLink, Trip, TripCapsule, TripInvite, TripMember, User } from '../models/index.js';
import type { AuthConfig, AuthContext } from '../types/api.js';
import { ApiError } from '../utils/api-error.js';
import { forgetUser } from './checklist.service.js';
import { deletePhotosOf } from './photo.service.js';
import { deleteFolder, deleteTripFiles } from './storage.service.js';
import type { Credentials } from '../validators/auth.validator.js';

const BCRYPT_ROUNDS = 12;
const ALGORITHM = 'HS256';
// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('wanderly-timing-placeholder', BCRYPT_ROUNDS);

type PublicUser = { id: string; email: string };

/** Signs a new access token. Each token has its own ID (jti) so logout can revoke just this one. */
function createSession(user: PublicUser, version: number, { jwtSecret, jwtExpiresIn }: AuthConfig) {
  const accessToken = jwt.sign({ email: user.email, ver: version }, jwtSecret, {
    algorithm: ALGORITHM,
    subject: user.id,
    jwtid: randomUUID(),
    expiresIn: /^\d+$/.test(jwtExpiresIn) ? Number(jwtExpiresIn) : (jwtExpiresIn as jwt.SignOptions['expiresIn']),
  });
  const { exp } = jwt.decode(accessToken) as jwt.JwtPayload;
  return { access_token: accessToken, token_type: 'bearer', expires_at: exp };
}

const isDuplicateKey = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

export async function register({ email, password }: Credentials, config: AuthConfig) {
  if (await User.exists({ email })) throw new ApiError(409, 'An account with this email already exists.');
  const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  try {
    const created = await User.create({ email, password_hash });
    const user = { id: created.id as string, email: created.email };
    return { user, session: createSession(user, 0, config) };
  } catch (error) {
    // Two registrations with the same email at once: the unique index rejects the second.
    if (isDuplicateKey(error)) throw new ApiError(409, 'An account with this email already exists.');
    throw error;
  }
}

export async function login({ email, password }: Credentials, config: AuthConfig) {
  const found = await User.findOne({ email }).select('+password_hash');
  const matches = await bcrypt.compare(password, found?.password_hash ?? DUMMY_HASH);
  if (!found || !matches) throw new ApiError(401, 'Invalid email or password.');
  const user = { id: found.id as string, email: found.email };
  return { user, session: createSession(user, found.token_version, config) };
}

/** Checks the signature, expiry and revocation of a token and returns who it belongs to. */
export async function verifyAccessToken(token: string, { jwtSecret }: AuthConfig): Promise<AuthContext> {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, jwtSecret, { algorithms: [ALGORITHM] }) as jwt.JwtPayload;
  } catch {
    throw new ApiError(401, 'Your session is invalid or expired. Please sign in again.');
  }
  if (!payload.sub || !payload.jti || !payload.exp) throw new ApiError(401, 'Your session is invalid or expired. Please sign in again.');
  const [user, revoked] = await Promise.all([User.findById(payload.sub), RevokedToken.exists({ _id: payload.jti })]);
  // A deleted account, a logged-out token, or a token from before a password change can no longer be used.
  const fromOldPassword = (payload.ver ?? 0) !== (user?.token_version ?? 0);
  if (!user || revoked || fromOldPassword) throw new ApiError(401, 'Your session is invalid or expired. Please sign in again.');
  return { userId: user.id as string, email: user.email, tokenId: payload.jti, tokenExpiresAt: new Date(payload.exp * 1000) };
}

/** Loads the user with the password hash and checks the given password; 401 when it is wrong. */
async function requirePassword(userId: string, password: string) {
  const user = await User.findById(userId).select('+password_hash');
  if (!user || !(await bcrypt.compare(password, user.password_hash))) throw new ApiError(401, 'The password is incorrect.');
  return user;
}

/**
 * Changes the password and signs out every existing session (all devices).
 * Returns a fresh session so the current browser stays signed in.
 */
export async function changePassword(userId: string, currentPassword: string, newPassword: string, config: AuthConfig) {
  const user = await requirePassword(userId, currentPassword);
  user.password_hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  user.token_version += 1;
  await user.save();
  const publicUser = { id: user.id as string, email: user.email };
  return { user: publicUser, session: createSession(publicUser, user.token_version, config) };
}

/**
 * Permanently deletes the account. Requires the password. Removed: the user's own trips with
 * everything in them (also other members' items), their diary entries everywhere, countries,
 * places, profile and memberships. Plan items and expenses they added to other people's trips
 * stay, because they are part of that shared trip.
 */
export async function deleteAccount(userId: string, password: string) {
  await requirePassword(userId, password);
  const ownedTripIds = await Trip.find({ user_id: userId }).distinct('_id');
  const ownedTrips = { trip_id: { $in: ownedTripIds } };
  // Photos: everything in my trips, and my own diary photos in other people's trips.
  await deletePhotosOf(await DiaryEntry.find({ $or: [ownedTrips, { user_id: userId }] }).distinct('_id'));
  // Time capsules: all of those in my trips, and my messages in other people's capsules.
  await deleteCapsuleRows({ trip_id: { $in: ownedTripIds } });
  await deleteNotesOf(userId);
  await TripCapsule.updateMany({ created_by: userId }, { $set: { created_by: null } });
  await Promise.all([...ownedTripIds.map((id) => deleteTripFiles(String(id))), deleteFolder('trip-photos', userId)]);
  const owned = { user_id: userId };
  await Promise.all([
    Activity.deleteMany(ownedTrips), Expense.deleteMany(ownedTrips), DiaryEntry.deleteMany(ownedTrips),
    TripMember.deleteMany(ownedTrips), TripInvite.deleteMany(ownedTrips), ShareLink.deleteMany(ownedTrips), Checklist.deleteMany(ownedTrips),
    Trip.deleteMany(owned), DiaryEntry.deleteMany(owned), TripMember.deleteMany(owned),
    Country.deleteMany(owned), City.deleteMany(owned), Location.deleteMany(owned), Profile.deleteOne({ _id: userId }), forgetUser(userId), forgetFriendships(userId), deleteFolder('avatars', userId),
  ]);
  await User.deleteOne({ _id: userId });
}

/** Ends this session: the token is stored as revoked until it would have expired anyway. */
export async function logout({ userId, tokenId, tokenExpiresAt }: AuthContext) {
  await RevokedToken.updateOne(
    { _id: tokenId },
    { $setOnInsert: { user_id: userId, expires_at: tokenExpiresAt } },
    { upsert: true },
  );
}
