import mongoose from 'mongoose';

const founderPostReadSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'FounderPost', required: true, index: true },
    readAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

founderPostReadSchema.index({ userId: 1, postId: 1 }, { unique: true });

export const FounderPostRead = mongoose.model('FounderPostRead', founderPostReadSchema);
