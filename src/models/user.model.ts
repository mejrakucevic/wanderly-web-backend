import { model, Schema } from 'mongoose';
import { schemaOptions } from './schema-options.js';

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  // bcrypt hash; never selected unless a query asks for it with .select('+password_hash').
  password_hash: { type: String, required: true, select: false },
  // Copied into every token as `ver`; raising it (on password change) invalidates all older tokens.
  token_version: { type: Number, default: 0 },
}, {
  ...schemaOptions,
  toJSON: {
    transform(_doc: unknown, ret: Record<string, unknown>) {
      return { id: String(ret._id), email: ret.email };
    },
  },
});

export const User = model('User', userSchema, 'users');

/**
 * Logged-out tokens (by their `jti`). MongoDB deletes each row automatically once the
 * token would have expired anyway, so the collection stays small.
 */
const revokedTokenSchema = new Schema({
  _id: { type: String },
  user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expires_at: { type: Date, required: true, expires: 0 },
}, { versionKey: false });

export const RevokedToken = model('RevokedToken', revokedTokenSchema, 'revoked_tokens');
