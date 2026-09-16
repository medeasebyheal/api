import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const topicResourceSchema = new mongoose.Schema(
  {
    topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic', required: true },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject' },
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

topicResourceSchema.index({ topic: 1 });
topicResourceSchema.index({ subject: 1 });
topicResourceSchema.index({ mobileOnly: 1 });
topicResourceSchema.index({ r2Key: 1 });
softDelete(topicResourceSchema);

export const TopicResource = mongoose.model('TopicResource', topicResourceSchema);
