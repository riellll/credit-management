import mongoose, { Schema, Model } from 'mongoose';

/**
 * Tracks AI chat and PDF upload usage per user, per time period, for rate
 * limiting. One document per (user_id, period). `period` is one of:
 *   - "day:YYYY-MM-DD"         → daily AI messages
 *   - "month:YYYY-MM"          → monthly AI messages
 *   - "upload-day:YYYY-MM-DD"  → daily PDF uploads
 *   - "chat-refund-day:YYYY-MM-DD" → failed AI messages given back that day
 */
export interface IChatUsage {
  user_id: string;
  period: string;
  count: number;
  updatedAt?: Date;
}

const ChatUsageSchema = new Schema<IChatUsage>(
  {
    user_id: { type: String, required: true },
    period: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

ChatUsageSchema.index({ user_id: 1, period: 1 }, { unique: true });

const ChatUsage: Model<IChatUsage> =
  mongoose.models.ChatUsage || mongoose.model<IChatUsage>('ChatUsage', ChatUsageSchema);

export default ChatUsage;
