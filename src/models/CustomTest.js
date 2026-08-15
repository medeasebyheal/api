import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const customTestSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, trim: true, default: 'Custom Grand Test' },
    distributionMode: { type: String, enum: ['equal', 'custom'], default: 'equal' },
    requestedCount: { type: Number, required: true },
    topicDistribution: [
      {
        topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic' },
        count: { type: Number, required: true },
      },
    ],
    mcqs: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Mcq' }],
    status: {
      type: String,
      enum: ['in_progress', 'completed'],
      default: 'in_progress',
    },
    answers: {
      type: Map,
      of: Number,
      default: {},
    },
    score: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

softDelete(customTestSchema);
customTestSchema.index({ student: 1, createdAt: -1 });

export const CustomTest = mongoose.model('CustomTest', customTestSchema);
