import mongoose from 'mongoose';

const mcqAiVerificationSchema = new mongoose.Schema(
  {
    fingerprint: { type: String, required: true, unique: true },
    question: { type: String, required: true },
    options: { type: [mongoose.Schema.Types.Mixed], default: [] },
    caseVignette: { type: String, default: '' },
    table: { type: mongoose.Schema.Types.Mixed, default: null },
    tableData: { type: mongoose.Schema.Types.Mixed, default: null },
    imageDescription: { type: String, default: '' },
    imageUrl: { type: String, default: '' },
    originalCorrectIndex: { type: Number, default: null },
    originalAnswer: { type: String, default: '' },
    explanation: { type: String, default: '' },
    sourceModel: { type: String, enum: ['Mcq', 'ProffMcq'], required: true },
    sourceMcqId: { type: mongoose.Schema.Types.ObjectId, required: true },
    sourceCreatedAt: { type: Date, default: null },
    sourceContext: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['pending', 'processing', 'failed', 'checked'], default: 'pending', index: true },
    category: { type: String, enum: ['correct', 'incorrect', 'needs_improvement'], default: null },
    confidence: { type: Number, min: 0, max: 100, default: null },
    aiExplanation: { type: String, default: '' },
    suggestedCorrectIndex: { type: Number, default: null },
    suggestedAnswer: { type: String, default: '' },
    suggestedImprovements: { type: [String], default: [] },
    verifiedAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
    leaseUntil: { type: Date, default: null },
    referencesSynced: { type: Boolean, default: false },
    duplicateCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

mcqAiVerificationSchema.index({ status: 1, sourceCreatedAt: 1, _id: 1 });
mcqAiVerificationSchema.index({ category: 1, verifiedAt: -1 });
mcqAiVerificationSchema.index({ reviewedAt: 1, sourceCreatedAt: 1, sourceMcqId: 1 });
mcqAiVerificationSchema.index({ duplicateCount: 1 });

export const McqAiVerification = mongoose.model('McqAiVerification', mcqAiVerificationSchema);
