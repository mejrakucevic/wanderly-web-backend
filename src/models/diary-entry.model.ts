import { model, Schema } from 'mongoose';
import { placeSchema } from './place.schema.js';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

const diaryEntrySchema = new Schema({
  user_id: ownerRef,
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  location_id: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
  place: { type: placeSchema, default: null },
  title: { type: String, required: true, maxlength: 150 },
  content: { type: String, default: '', maxlength: 50000 },
  entry_date: { ...dateString, default: () => new Date().toISOString().slice(0, 10) },
  // private: only the author. trip: every member of the trip. public: also visitors of the trip's share links.
  visibility: { type: String, enum: ['private', 'trip', 'public'], default: 'private' },
  // When the author posted it to the Wanderly feed (everyone signed in can read it); null = not posted.
  // Only public entries can be posted, and only on purpose: "public" alone doesn't post it.
  posted_at: { type: Date, default: null },
}, schemaOptions);

diaryEntrySchema.index({ user_id: 1, trip_id: 1, entry_date: -1 });
diaryEntrySchema.index({ posted_at: -1, _id: -1 }, { partialFilterExpression: { posted_at: { $type: 'date' } } });

export const DiaryEntry = model('DiaryEntry', diaryEntrySchema, 'diary_entries');
