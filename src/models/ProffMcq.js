import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const proffMcqSchema = new mongoose.Schema(
  {
    university: { type: String, enum: ['jsmu', 'other'], required: true },
    proffYear: { type: mongoose.Schema.Types.ObjectId, required: true },
    proffPaper: { type: mongoose.Schema.Types.ObjectId },
    proffSubject: { type: mongoose.Schema.Types.ObjectId },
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

proffMcqSchema.index({ proffYear: 1, proffPaper: 1 });
proffMcqSchema.index({ proffYear: 1, proffSubject: 1 });
proffMcqSchema.index({ createdAt: 1, _id: 1 });
softDelete(proffMcqSchema);

export const ProffMcq = mongoose.model('ProffMcq', proffMcqSchema);
