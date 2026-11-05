import mongoose from 'mongoose';

const promoCodePurchaseSchema = new mongoose.Schema(
  {
    promoCode: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PromoCode',
      required: true,
      index: true,
    },
    // Historical snapshots of Promo Code
    promoCodeString: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    discountType: {
      type: String,
      enum: ['fixed', 'percent'],
      required: true,
    },
    discountValue: {
      type: Number,
      required: true,
      min: 0,
    },

    // User relationship & snapshot
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
    },
    userEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    // Package relationship & snapshot
    package: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Package',
      required: true,
      index: true,
    },
    packageName: {
      type: String,
      required: true,
      trim: true,
    },

    // Financial calculations (immutable snapshots)
    originalPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    discountAmount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    finalAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    // Payment / Order references
    payment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Payment',
      required: true,
      unique: true, // Prevents duplicate purchase records per payment
      index: true,
    },
    transactionId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    purchaseDate: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ['successful', 'refunded'],
      default: 'successful',
      index: true,
    },
    refundedAt: {
      type: Date,
    },
    refundReason: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

// Compound indexes for fast reporting and filtering
promoCodePurchaseSchema.index({ promoCode: 1, paymentStatus: 1, purchaseDate: -1 });
promoCodePurchaseSchema.index({ package: 1, purchaseDate: -1 });
promoCodePurchaseSchema.index({ purchaseDate: -1 });

export const PromoCodePurchase = mongoose.model('PromoCodePurchase', promoCodePurchaseSchema);

