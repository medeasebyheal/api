import mongoose from 'mongoose';

const mcqAiVerificationReferenceSchema = new mongoose.Schema(
  {
    verification: { type: mongoose.Schema.Types.ObjectId, ref: 'McqAiVerification', required: true, index: true },
    mcqModel: { type: String, enum: ['Mcq', 'ProffMcq'], required: true },
    mcqId: { type: mongoose.Schema.Types.ObjectId, required: true },
    question: { type: String, default: '' },
    options: { type: [mongoose.Schema.Types.Mixed], default: [] },
    caseVignette: { type: String, default: '' },
    table: { type: mongoose.Schema.Types.Mixed, default: null },
    tableData: { type: mongoose.Schema.Types.Mixed, default: null },
    imageDescription: { type: String, default: '' },
    imageUrl: { type: String, default: '' },
    originalCorrectIndex: { type: Number, default: null },
    originalAnswer: { type: String, default: '' },
    explanation: { type: String, default: '' },
    createdAt: { type: Date, default: null },
    topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic', default: null },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null },
    sourceContext: { type: mongoose.Schema.Types.Mixed, default: {} },
    isDuplicate: { type: Boolean, default: false, index: true },
    status: { type: String, enum: ['pending', 'processing', 'failed', 'checked'], default: 'pending', index: true },
    category: { type: String, enum: ['correct', 'incorrect', 'needs_improvement'], default: null },
  },
  { timestamps: true }
);

mcqAiVerificationReferenceSchema.index({ mcqModel: 1, mcqId: 1 }, { unique: true });
mcqAiVerificationReferenceSchema.index({ status: 1, category: 1, createdAt: -1, _id: 1 });
mcqAiVerificationReferenceSchema.index({ isDuplicate: 1, createdAt: -1, _id: 1 });

export const McqAiVerificationReference = mongoose.model(
  'McqAiVerificationReference',
  mcqAiVerificationReferenceSchema
);
