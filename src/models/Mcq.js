import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const mcqSchema = new mongoose.Schema(
  {
    topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic', default: null },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null },
    mcqSet: { type: String, trim: true, default: '' },
    question: { type: String, default: '' },
    options: [{ type: mongoose.Schema.Types.Mixed, required: true }],
    correctIndex: { type: Number, required: true },
    explanation: { type: String, default: '' },
    type: { type: String, enum: ['text', 'image', 'guess_until_correct', 'table_based'], default: 'guess_until_correct' },
    imageUrl: { type: String, trim: true },
    imageDescription: { type: String, trim: true },
    explanationImageUrl: { type: String, trim: true },
    format: { type: String, enum: ['standard', 'table', 'question_set'], default: 'standard' },
    questionType: { type: String, enum: ['STANDARD', 'TABLE_BASED'], default: 'STANDARD' },
    table: { type: mongoose.Schema.Types.Mixed },
    tableData: { type: mongoose.Schema.Types.Mixed },
    caseVignette: { type: String, default: '' },
    questionSetId: { type: String, trim: true },
    itemNumber: { type: Number },
    totalItems: { type: Number },
  },
  { timestamps: true }
);
softDelete(mcqSchema);

mcqSchema.index({ topic: 1, mcqSet: 1 });
mcqSchema.index({ topic: 1 });
mcqSchema.index({ subject: 1, mcqSet: 1 });
mcqSchema.index({ subject: 1 });
mcqSchema.index({ createdAt: 1, _id: 1 });

export const Mcq = mongoose.model('Mcq', mcqSchema);
