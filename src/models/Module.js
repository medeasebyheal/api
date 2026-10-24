import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const moduleSchema = new mongoose.Schema(
  {
    program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', index: true },
    year: { type: mongoose.Schema.Types.ObjectId, ref: 'Year', required: true },
    name: { type: String, required: true, trim: true },
    imageUrl: { type: String, trim: true, default: '' },
    mobileImageUrl: { type: String, trim: true, default: '' },
    subjectIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Subject' }],
    universityType: { type: String, enum: ['Other', 'DOW/KMU', 'Both'], default: 'Other' },
    isProffBuster: { type: Boolean, default: false },
  },
  { timestamps: true }
);
softDelete(moduleSchema);

// Auto-derive program from year if not explicitly provided
moduleSchema.pre('save', async function (next) {
  if (!this.program && this.year) {
    try {
      const Year = mongoose.model('Year');
      const yearDoc = await Year.findById(this.year).select('program').lean();
      if (yearDoc?.program) {
        this.program = yearDoc.program;
      }
    } catch (_) {}
  }
  next();
});

// indexes
moduleSchema.index({ year: 1 });
moduleSchema.index({ program: 1, year: 1 });
moduleSchema.index({ program: 1, createdAt: 1 });
moduleSchema.index({ createdAt: 1 });

export const Module = mongoose.model('Module', moduleSchema);
