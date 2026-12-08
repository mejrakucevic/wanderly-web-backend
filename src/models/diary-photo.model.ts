import { model, Schema } from 'mongoose';
import { ownerRef, schemaOptions } from './schema-options.js';

/** A photo of a diary entry: the file is in the "trip-photos" bucket at storage_path (like the app's diary_photos). */
const diaryPhotoSchema = new Schema({
  entry_id: { type: Schema.Types.ObjectId, ref: 'DiaryEntry', required: true },
  user_id: ownerRef, // who added it (the entry's author)
  storage_path: { type: String, required: true, maxlength: 300 },
  sort_order: { type: Number, default: 0, min: 0 },
}, schemaOptions);

diaryPhotoSchema.index({ entry_id: 1, sort_order: 1, created_at: 1 });

export const DiaryPhoto = model('DiaryPhoto', diaryPhotoSchema, 'diary_photos');
