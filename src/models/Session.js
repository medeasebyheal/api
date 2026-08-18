import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userAgent: { type: String, trim: true },
    ip: { type: String, trim: true },
    deviceId: { type: String, trim: true },
    valid: { type: Boolean, default: true },
  },
  { timestamps: true }
);

sessionSchema.index({ user: 1, valid: 1 });

export const Session = mongoose.model('Session', sessionSchema);
