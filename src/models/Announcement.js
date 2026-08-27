import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const announcementSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    imageUrl: { type: String, default: null, trim: true },
    type: {
      type: String,
      enum: ['info', 'warning', 'urgent', 'success'],
      default: 'info',
    },
    isActive: { type: Boolean, default: true },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

softDelete(announcementSchema);

export const Announcement = mongoose.model('Announcement', announcementSchema);
