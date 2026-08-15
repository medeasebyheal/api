import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const mcqReportSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    mcq: { type: mongoose.Schema.Types.ObjectId, ref: 'Mcq', required: true },
    topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic' },
    contactNumber: { type: String, required: true, trim: true },
    reason: { type: String, required: true, trim: true },
    studentImage: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['pending', 'resolved', 'rejected'],
      default: 'pending',
    },
    adminReason: { type: String, trim: true, default: '' },
    adminImage: { type: String, trim: true, default: '' },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
  },
  { timestamps: true }
);

softDelete(mcqReportSchema);
mcqReportSchema.index({ student: 1, createdAt: -1 });
mcqReportSchema.index({ status: 1, createdAt: -1 });

export const McqReport = mongoose.model('McqReport', mcqReportSchema);
