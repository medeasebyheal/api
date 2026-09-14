import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const reactionSubSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: ['like', 'love', 'applause', 'insightful', 'helpful'],
      required: true,
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const founderPostSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true, default: '' },
    content: { type: String, required: true, trim: true },
    author: {
      name: { type: String, default: 'Muneeb Farooqi', trim: true },
      title: { type: String, default: 'Founder & MBBS, Final Year', trim: true },
      avatarUrl: { type: String, default: null, trim: true },
    },
    tag: {
      type: String,
      trim: true,
      default: 'Weekly Update',
    },
    signatureText: { type: String, default: 'Muneeb Farooqi', trim: true },
    imageUrl: { type: String, default: null, trim: true },
    isPublished: { type: Boolean, default: true },
    publishedAt: { type: Date, default: Date.now },
    reactions: [reactionSubSchema],
    reactionCounts: {
      like: { type: Number, default: 0, min: 0 },
      love: { type: Number, default: 0, min: 0 },
      applause: { type: Number, default: 0, min: 0 },
      insightful: { type: Number, default: 0, min: 0 },
      helpful: { type: Number, default: 0, min: 0 },
      total: { type: Number, default: 0, min: 0 },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

founderPostSchema.index({ isPublished: 1, publishedAt: -1 });
founderPostSchema.index({ 'reactions.userId': 1 });

softDelete(founderPostSchema);

export const FounderPost = mongoose.model('FounderPost', founderPostSchema);
