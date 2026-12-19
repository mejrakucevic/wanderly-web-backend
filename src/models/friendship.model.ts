import { model, Schema } from 'mongoose';
import { schemaOptions } from './schema-options.js';

/**
 * A friend request, and once accepted, a friendship. One per pair of people (`pair` is both user
 * IDs sorted), whoever asked first.
 */
const friendshipSchema = new Schema({
  requester: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  addressee: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  pair: { type: String, required: true, unique: true },
  status: { type: String, enum: ['pending', 'accepted'], default: 'pending' },
  accepted_at: { type: Date, default: null },
}, schemaOptions);

export const Friendship = model('Friendship', friendshipSchema, 'friendships');
