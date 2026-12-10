import mongoose from 'mongoose';

const cursorSchema = new mongoose.Schema(
  {
    createdAt: { type: Date, default: null },
    id: { type: mongoose.Schema.Types.ObjectId, default: null },
    exhausted: { type: Boolean, default: false },
  },
  { _id: false }
);

const mcqAiVerificationJobSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'global' },
    status: { type: String, enum: ['idle', 'running', 'paused', 'completed'], default: 'idle' },
    phase: { type: String, enum: ['discovering', 'verifying', 'complete'], default: 'discovering' },
    mcqCursor: { type: cursorSchema, default: () => ({}) },
    proffMcqCursor: { type: cursorSchema, default: () => ({}) },
    totalMcqs: { type: Number, default: 0 },
    uniqueDiscovered: { type: Number, default: 0 },
    scannedMcqs: { type: Number, default: 0 },
    batchNumber: { type: Number, default: 0 },
    currentBatchProcessed: { type: Number, default: 0 },
    currentBatchVerificationIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'McqAiVerification' }],
      default: [],
    },
    reviewBatchState: {
      type: String,
      enum: ['empty', 'fetching', 'fetched', 'assessing', 'ready_for_review', 'complete'],
      default: 'empty',
    },
    reviewBatchNumber: { type: Number, default: 0 },
    reviewBatchFetchedAt: { type: Date, default: null },
    lastBatchAt: { type: Date, default: null },
    lockToken: { type: String, default: '' },
    leaseUntil: { type: Date, default: null },
    lastError: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, _id: false }
);

export const McqAiVerificationJob = mongoose.model('McqAiVerificationJob', mcqAiVerificationJobSchema);
