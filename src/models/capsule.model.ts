import { model, Schema } from 'mongoose';
import { dateString, ownerRef, schemaOptions } from './schema-options.js';

/**
 * Time capsules (like the app's trip_capsules / capsule_notes): messages, each with an optional
 * photo, that a trip's travellers seal until `opens_on` (counted in UTC). Until then the API never
 * returns a message or photo, not even to its author: see services/capsule.service.ts.
 */
const tripCapsuleSchema = new Schema({
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
  created_by: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // null once that account is deleted
  title: { type: String, required: true, minlength: 1, maxlength: 100 },
  opens_on: { ...dateString, required: true },
}, schemaOptions);

const capsuleNoteSchema = new Schema({
  capsule_id: { type: Schema.Types.ObjectId, ref: 'TripCapsule', required: true },
  trip_id: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
  user_id: ownerRef,
  message: { type: String, default: '', maxlength: 2000 },
  // A trip photo "<trip id>/<user id>/<file>"; never signed while the capsule is sealed.
  photo_path: { type: String, default: null, maxlength: 300 },
}, schemaOptions);

// One message per person per capsule.
capsuleNoteSchema.index({ capsule_id: 1, user_id: 1 }, { unique: true });
capsuleNoteSchema.index({ photo_path: 1 }, { partialFilterExpression: { photo_path: { $type: 'string' } } });

export const TripCapsule = model('TripCapsule', tripCapsuleSchema, 'trip_capsules');
export const CapsuleNote = model('CapsuleNote', capsuleNoteSchema, 'capsule_notes');
