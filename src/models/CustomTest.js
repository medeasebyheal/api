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
    attemptHistory: {
      type: Map,
      of: [
        {
          attemptNumber: { type: Number, required: true },
          selectedIndex: { type: Number, required: true },
          isCorrect: { type: Boolean, required: true },
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: {},
    },
    firstAttemptStats: {
      correctCount: { type: Number, default: 0 },
      incorrectCount: { type: Number, default: 0 },
      unansweredCount: { type: Number, default: 0 },
      accuracyPercentage: { type: Number, default: 0 },
    },
    eventualSuccessCount: { type: Number, default: 0 },
    mcqResults: [
      {
        mcqId: { type: mongoose.Schema.Types.ObjectId, ref: 'Mcq' },
        question: { type: String },
        imageUrl: { type: String },
        options: { type: [mongoose.Schema.Types.Mixed] },
        correctIndex: { type: Number },
        selectedIndex: { type: Number },
        isCorrect: { type: Boolean },
        firstGuessIndex: { type: Number },
        firstGuessCorrect: { type: Boolean },
        eventualSuccess: { type: Boolean },
        attempts: [
          {
            attemptNumber: { type: Number },
            selectedIndex: { type: Number },
            isCorrect: { type: Boolean },
            timestamp: { type: Date },
          },
        ],
        explanation: { type: String },
        explanationImageUrl: { type: String },
      },
    ],
    score: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

softDelete(customTestSchema);
customTestSchema.index({ student: 1, createdAt: -1 });

export const CustomTest = mongoose.model('CustomTest', customTestSchema);
