import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const subjectResourceSchema = new mongoose.Schema(
  {
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    type: { type: String, enum: ['pdf', 'link'], required: true },
    title: { type: String, required: true, trim: true },
    url: { type: String, trim: true },
    r2Key: { type: String, trim: true },
    originalFileName: { type: String, trim: true },
    fileSize: { type: Number },
    contentType: { type: String, default: 'application/pdf' },
    storageProvider: { type: String, enum: ['r2', 'cloudinary', 'external'], default: 'external' },
    mobileOnly: { type: Boolean, default: false },
  },
  { timestamps: true }
);

subjectResourceSchema.index({ subject: 1 });
subjectResourceSchema.index({ mobileOnly: 1 });
subjectResourceSchema.index({ r2Key: 1 });
softDelete(subjectResourceSchema);

export const SubjectResource = mongoose.model('SubjectResource', subjectResourceSchema);
