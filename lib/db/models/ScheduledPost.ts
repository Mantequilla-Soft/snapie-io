import mongoose, { Schema, Document, Model } from 'mongoose';

export type ScheduledPostStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'cancelled';

/** A snap or post the user composed now, to be broadcast by the scheduler
 *  account at `publishAt`. `operations` are stored as the composer built them;
 *  for snaps only the container permlink is replaced at publish time. A retry
 *  moves `publishAt` later. */
export interface IScheduledPost extends Document {
  username: string;
  kind: 'snap' | 'post';
  permlink: string;
  /** Post title; empty for snaps. */
  title: string;
  operations: [string, Record<string, unknown>][];
  /** Plain body, kept for the "Scheduled" list. */
  body: string;
  publishAt: Date;
  status: ScheduledPostStatus;
  attempts: number;
  /** When the current/last publish attempt claimed this row. */
  claimedAt?: Date;
  lastError?: string;
  txId?: string;
  publishedAt?: Date;
  createdAt: Date;
}

const ScheduledPostSchema = new Schema<IScheduledPost>({
  username: { type: String, required: true },
  kind: { type: String, enum: ['snap', 'post'], default: 'snap' },
  permlink: { type: String, required: true },
  title: { type: String, default: '' },
  operations: { type: Schema.Types.Mixed, required: true },
  body: { type: String, required: true },
  publishAt: { type: Date, required: true },
  status: {
    type: String,
    enum: ['pending', 'publishing', 'published', 'failed', 'cancelled'],
    default: 'pending',
  },
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date },
  lastError: { type: String },
  txId: { type: String },
  publishedAt: { type: Date },
  createdAt: { type: Date, default: Date.now },
});

// The publisher's query: what is due now.
ScheduledPostSchema.index({ status: 1, publishAt: 1 });
// A user's own list.
ScheduledPostSchema.index({ username: 1, publishAt: -1 });
// One schedule per snap.
ScheduledPostSchema.index({ username: 1, permlink: 1 }, { unique: true });

export const ScheduledPost: Model<IScheduledPost> =
  mongoose.models.ScheduledPost || mongoose.model<IScheduledPost>('ScheduledPost', ScheduledPostSchema);
