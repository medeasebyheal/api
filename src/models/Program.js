import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const programSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, trim: true, uppercase: true },
    description: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true },
    isDefault: { type: Boolean, default: false },
    durationYears: { type: Number, default: 5, min: 1, max: 10 },
    order: { type: Number, default: 0 },
  },
  { timestamps: true }
);

programSchema.index({ code: 1 }, { partialFilterExpression: { deleted: { $ne: true } } });
programSchema.index({ isActive: 1, order: 1 });
softDelete(programSchema);

export const Program = mongoose.model('Program', programSchema);
