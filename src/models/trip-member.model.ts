import { model, Schema } from 'mongoose';
import { schemaOptions } from './schema-options.js';

/**
 * People a trip is shared with. The owner is not stored here: the owner is always `trips.user_id`.
 * editor: may change the plan and expenses. viewer: may only read (and keep their own diary).
 */
const tripMemberSchema = new Schema({
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, required: true, enum: ['editor', 'viewer'] },
  added_by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, schemaOptions);

tripMemberSchema.index({ trip_id: 1, user_id: 1 }, { unique: true });
tripMemberSchema.index({ user_id: 1 }); // "trips shared with me"

export const TripMember = model('TripMember', tripMemberSchema, 'trip_members');

/**
 * Invite links. Only a SHA-256 hash of the secret token is stored, so a database leak
 * does not reveal working links. MongoDB deletes each invite once it expires.
 */
const tripInviteSchema = new Schema({
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
  role: { type: String, required: true, enum: ['editor', 'viewer'] },
  token_hash: { type: String, required: true, unique: true },
  created_by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expires_at: { type: Date, required: true, expires: 0 },
  max_uses: { type: Number, default: null, min: 1 },
  uses: { type: Number, default: 0, min: 0 },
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

export const TripInvite = model('TripInvite', tripInviteSchema, 'trip_invites');
