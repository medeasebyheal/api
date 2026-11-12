import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userAgent: { type: String, trim: true },
    ip: { type: String, trim: true },
    deviceId: { type: String, trim: true },
    deviceName: { type: String, trim: true },
    deviceFingerprint: { type: String, trim: true, index: true },
    deviceMeta: { type: mongoose.Schema.Types.Mixed },
    deviceBound: { type: Boolean, default: false },
    verifiedAt: { type: Date },
    lastSeen: { type: Date },
    valid: { type: Boolean, default: true },
  },
  { timestamps: true }
);

sessionSchema.index({ user: 1, valid: 1 });

export const Session = mongoose.model('Session', sessionSchema);
