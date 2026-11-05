import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { Payment } from '../models/Payment.js';
import { PromoCode } from '../models/PromoCode.js';
import { Package } from '../models/Package.js';
import { User } from '../models/User.js';
import { PromoCodePurchase } from '../models/PromoCodePurchase.js';

export async function backfillPromoPurchases() {
  await connectDB();
  console.log('Connected to database. Searching for existing approved promo payments...');

  const payments = await Payment.find({
    promoCode: { $ne: null },
    status: { $in: ['approved', 'completed', 'successful', 'refunded'] },
  })
    .populate('user')
    .populate('package')
    .populate('promoCode');

  console.log(`Found ${payments.length} approved/refunded payment(s) with promoCode.`);

  let createdCount = 0;
  let skippedCount = 0;

  for (const payment of payments) {
    const existing = await PromoCodePurchase.findOne({ payment: payment._id });
    if (existing) {
      skippedCount++;
      continue;
    }

    const promo = payment.promoCode;
    const pkg = payment.package;
    const user = payment.user;

    const originalPrice = payment.originalAmount != null
      ? payment.originalAmount
      : (payment.packageSnapshot?.price || pkg?.price || payment.amount);

    const discountAmount = payment.discountAmount != null
      ? payment.discountAmount
      : Math.max(0, originalPrice - payment.amount);

    const finalAmount = payment.amount;

    const promoCodeString = payment.promoCodeSnapshot?.code || promo?.code || 'PROMO';
    const discountType = payment.promoCodeSnapshot?.discountType || promo?.discountType || 'fixed';
    const discountValue = payment.promoCodeSnapshot?.discountValue ?? (promo?.discountValue || 0);

    await PromoCodePurchase.create({
      promoCode: promo?._id || payment.promoCode,
      promoCodeString,
      discountType,
      discountValue,
      user: user?._id || payment.user,
      userName: user?.name || 'Student',
      userEmail: user?.email || '',
      package: pkg?._id || payment.package,
      packageName: payment.packageSnapshot?.name || pkg?.name || 'Package',
      originalPrice,
      discountAmount,
      finalAmount,
      payment: payment._id,
      transactionId: payment.subscriptionId || String(payment._id),
      purchaseDate: payment.verifiedAt || payment.createdAt || new Date(),
      paymentStatus: payment.status === 'refunded' ? 'refunded' : 'successful',
      refundedAt: payment.refundedAt,
      refundReason: payment.refundReason,
    });

    createdCount++;
  }

  console.log(`Backfill finished. Created: ${createdCount}, Skipped (already existed): ${skippedCount}`);
}

// If executed directly
if (process.argv[1]?.endsWith('backfillPromoPurchases.js')) {
  backfillPromoPurchases()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Backfill error:', err);
      process.exit(1);
    });
}

