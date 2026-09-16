import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const moduleResourceSchema = new mongoose.Schema(
  {
    module: { type: mongoose.Schema.Types.ObjectId, ref: 'Module', required: true },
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

moduleResourceSchema.index({ module: 1 });
moduleResourceSchema.index({ mobileOnly: 1 });
moduleResourceSchema.index({ r2Key: 1 });
softDelete(moduleResourceSchema);

export const ModuleResource = mongoose.model('ModuleResource', moduleResourceSchema);
