import { model, Schema } from 'mongoose';
import { schemaOptions } from './schema-options.js';

// One profile per user; its _id is the user's _id.
const profileSchema = new Schema({
  _id: { type: Schema.Types.ObjectId, ref: 'User' },
  username: { type: String, default: null, match: /^[A-Za-z0-9_]{3,30}$/ },
  full_name: { type: String, default: null, maxlength: 150 },
  avatar_path: { type: String, default: null, maxlength: 1024 },
  bio: { type: String, default: null, maxlength: 2000 },
  // Private: others who aren't friends see only the name and photo (bio, posts, passport and stats are hidden).
  private: { type: Boolean, default: false },
}, schemaOptions);

// Usernames are unique, but any number of profiles may have none.
profileSchema.index({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: 'string' } } });

export const Profile = model('Profile', profileSchema, 'profiles');
