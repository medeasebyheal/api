import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    package: { type: mongoose.Schema.Types.ObjectId, ref: 'Package', required: true },
    amount: { type: Number, required: true },
    originalAmount: { type: Number },
    discountAmount: { type: Number, default: 0 },
    promoCode: { type: mongoose.Schema.Types.ObjectId, ref: 'PromoCode' },
    promoCodeSnapshot: {
      code: { type: String, uppercase: true, trim: true },
      discountType: { type: String, enum: ['fixed', 'percent'] },
      discountValue: { type: Number },
    },
    packageSnapshot: {
      name: { type: String, trim: true },
      price: { type: Number },
    },
    receiptUrl: { type: String, required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'refunded'], default: 'pending' },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: { type: Date },
    rejectionReason: { type: String },
    refundedAt: { type: Date },
    refundReason: { type: String },
    academicDetails: {
      institution: { type: String, trim: true },
      college: { type: String, trim: true },
      rollNumber: { type: String, trim: true },
      batch: { type: String, trim: true },
      year: { type: Number },
      part: { type: Number },
    },
    subscriptionId: { type: String, index: { unique: true, sparse: true } },
  },
  { timestamps: true }
);

paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ user: 1, createdAt: -1 });
paymentSchema.index({ createdAt: -1 });

export const Payment = mongoose.model('Payment', paymentSchema);
