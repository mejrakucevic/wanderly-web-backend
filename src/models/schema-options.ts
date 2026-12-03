import { Schema } from 'mongoose';

/** YYYY-MM-DD strings sort and compare correctly as text, so dates are stored that way. */
export const dateString = { type: String, match: /^\d{4}-\d{2}-\d{2}$/ };
export const ownerRef = { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true };

/**
 * Shared options: snake_case timestamps like the original API, and JSON output with
 * `id` instead of Mongo's `_id`, without the internal version key.
 */
export const schemaOptions = {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false,
  toJSON: {
    transform(_doc: unknown, ret: Record<string, unknown>) {
      const { _id, ...rest } = ret;
      return { id: String(_id), ...rest };
    },
  },
} as const;
