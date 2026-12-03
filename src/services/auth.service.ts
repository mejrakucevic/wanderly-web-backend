import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { RevokedToken, User } from '../models/index.js';
import type { AuthConfig, AuthContext } from '../types/api.js';
import { ApiError } from '../utils/api-error.js';
import type { Credentials } from '../validators/auth.validator.js';

const BCRYPT_ROUNDS = 12;
const ALGORITHM = 'HS256';
// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('wanderly-timing-placeholder', BCRYPT_ROUNDS);

type PublicUser = { id: string; email: string };

/** Signs a new access token. Each token has its own ID (jti) so logout can revoke just this one. */
function createSession(user: PublicUser, { jwtSecret, jwtExpiresIn }: AuthConfig) {
  const accessToken = jwt.sign({ email: user.email }, jwtSecret, {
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
    return { user, session: createSession(user, config) };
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
  return { user, session: createSession(user, config) };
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
  // A deleted account or a logged-out token can no longer be used.
  if (!user || revoked) throw new ApiError(401, 'Your session is invalid or expired. Please sign in again.');
  return { userId: user.id as string, email: user.email, tokenId: payload.jti, tokenExpiresAt: new Date(payload.exp * 1000) };
}

/** Ends this session: the token is stored as revoked until it would have expired anyway. */
export async function logout({ userId, tokenId, tokenExpiresAt }: AuthContext) {
  await RevokedToken.updateOne(
    { _id: tokenId },
    { $setOnInsert: { user_id: userId, expires_at: tokenExpiresAt } },
    { upsert: true },
  );
}
