import mongoose from 'mongoose';

const adminAuditLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: true, index: true },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    adminName: { type: String, trim: true },
    adminEmail: { type: String, trim: true },
    adminRole: { type: String, trim: true },
    affectedUsersCount: { type: Number, default: 0 },
    affectedDevicesCount: { type: Number, default: 0 },
    invalidatedSessionsCount: { type: Number, default: 0 },
    details: { type: mongoose.Schema.Types.Mixed },
    ipAddress: { type: String, trim: true },
    userAgent: { type: String, trim: true },
    performedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

adminAuditLogSchema.index({ action: 1, performedAt: -1 });

export const AdminAuditLog = mongoose.model('AdminAuditLog', adminAuditLogSchema);

