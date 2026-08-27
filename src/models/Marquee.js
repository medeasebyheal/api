import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const marqueeSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
    speed: { type: Number, default: 25 }, // scroll animation speed in seconds
    bgColor: { type: String, default: '#1A938F', trim: true },
    textColor: { type: String, default: '#ffffff', trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

softDelete(marqueeSchema);

export const Marquee = mongoose.model('Marquee', marqueeSchema);
