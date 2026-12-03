import { model, Schema } from 'mongoose';
import { schemaOptions } from './schema-options.js';

/**
 * Public read-only links to a trip ("follow my trip"), for people without an account.
 * Only the SHA-256 hash of the secret token is stored. A link without expires_at works
 * until the owner deletes it; one with expires_at is removed by MongoDB when it expires.
 */
const shareLinkSchema = new Schema({
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
  token_hash: { type: String, required: true, unique: true },
  created_by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  label: { type: String, default: null, maxlength: 100 },
  show_plan: { type: Boolean, default: true },
  show_diary: { type: Boolean, default: false },
  expires_at: { type: Date, default: null, expires: 0 },
  view_count: { type: Number, default: 0, min: 0 },
  last_viewed_at: { type: Date, default: null },
}, {
  ...schemaOptions,
  toJSON: {
    transform(_doc: unknown, ret: Record<string, unknown>) {
      const { _id, ...rest } = ret;
      delete rest.token_hash; // the secret's hash never leaves the server
      return { id: String(_id), ...rest };
    },
  },
});

export const ShareLink = model('ShareLink', shareLinkSchema, 'trip_share_links');
