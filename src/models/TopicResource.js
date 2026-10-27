import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const topicResourceSchema = new mongoose.Schema(
  {
    topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic', required: true },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject' },
    type: { type: String, enum: ['pdf', 'link', 'image_document'], required: true },
    title: { type: String, required: true, trim: true },
    url: { type: String, trim: true },
    r2Key: { type: String, trim: true },
    originalFileName: { type: String, trim: true },
    fileSize: { type: Number },
    contentType: { type: String, default: 'application/pdf' },
    storageProvider: { type: String, enum: ['r2', 'cloudinary', 'external', 'local'], default: 'external' },
    mobileOnly: { type: Boolean, default: false },
    renderingMode: { type: String, enum: ['pdf', 'images'], default: 'pdf' },
    status: { type: String, enum: ['draft', 'uploading', 'ready', 'published'], default: 'published' },
    pageCount: { type: Number, default: 0 },
    pages: [
      {
        pageNumber: { type: Number, required: true },
        r2Key: { type: String, required: true, trim: true },
        url: { type: String, trim: true },
        fallbackUrl: { type: String, trim: true },
        fileName: { type: String, trim: true },
        fileSize: { type: Number, default: 0 },
        contentType: { type: String, default: 'image/jpeg' },
        width: { type: Number },
        height: { type: Number },
      },
    ],
  },
  { timestamps: true }
);

topicResourceSchema.index({ topic: 1 });
topicResourceSchema.index({ subject: 1 });
topicResourceSchema.index({ mobileOnly: 1 });
topicResourceSchema.index({ renderingMode: 1 });
topicResourceSchema.index({ status: 1 });
topicResourceSchema.index({ r2Key: 1 });
softDelete(topicResourceSchema);

export const TopicResource = mongoose.model('TopicResource', topicResourceSchema);
