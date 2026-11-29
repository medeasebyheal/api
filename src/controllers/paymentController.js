import mongoose from 'mongoose';
import { Payment } from '../models/Payment.js';
import { PromoCode } from '../models/PromoCode.js';
import { PromoCodePurchase } from '../models/PromoCodePurchase.js';
import { UserPackage } from '../models/UserPackage.js';
import { User } from '../models/User.js';
import { Package } from '../models/Package.js';
import { Program } from '../models/Program.js';
import { Plan } from '../models/Plan.js';
import Counter from '../models/Counter.js';
import { sendPaymentApproved, sendPaymentRejected, sendAccountVerified, sendPaymentReceived } from '../utils/email.js';
import { getUserUniversityType, getPackageUniversityType } from '../utils/access.js';
import { isFreeTrialPackage } from '../config/freeTrial.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';

const parseOptionalNumber = (val) => {
  if (val === undefined || val === null) return undefined;
  const trimmed = String(val).trim();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null' || trimmed === 'NaN') return undefined;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : undefined;
};

export const create = async (req, res, next) => {
  try {
    const {
      packageId,
      amount,
      promoCode: promoCodeInput,
      institution,
      college,
      rollNumber,
      batch,
      year,
      part,
    } = req.body;

    const receiptUrl = req.file?.url;
    if (!receiptUrl) return res.status(400).json({ message: 'Receipt image is required' });

    if (!packageId || !mongoose.Types.ObjectId.isValid(packageId)) {
      return res.status(400).json({ message: 'Valid packageId is required' });
    }

    const pkg = await Package.findById(packageId);
    if (!pkg || pkg.isActive === false) return res.status(404).json({ message: 'Package not found or inactive' });

    // Validate program restrictions
    if (pkg.program && req.user.program) {
      const pkgProgId = String(pkg.program._id || pkg.program);
      const userProgId = String(req.user.program._id || req.user.program);
      if (pkgProgId !== userProgId) {
        return res.status(400).json({
          message: 'This package belongs to a different academic program and cannot be purchased for your account.'
        });
      }
    }

    // Validate university restrictions
    const userUniv = getUserUniversityType(req.user, { institution, college, rollNumber, batch, year, part });
    const pkgUniv = getPackageUniversityType(pkg);

    const isMasterProff =
      pkg.type === 'master_proff' ||
      pkg.type === 'master_proff-free' ||
      pkg.type === 'dow_kmu_master_proff' ||
      pkg.type === 'dow_kmu_master_proff-free';

    if (pkgUniv !== 'Both') {
      if (pkgUniv === 'DOW/KMU' && userUniv === 'Other') {
        return res.status(400).json({
          message: isMasterProff
            ? 'This Proff package is only available for DOW/KMU students.'
            : 'This package is only available for DOW/KMU students.'
        });
      }
      if (pkgUniv === 'Other' && userUniv === 'DOW/KMU') {
        return res.status(400).json({
          message: isMasterProff
            ? 'This Proff package is only available for JSMU students.'
            : 'This package is only available for JSMU students.'
        });
      }
    }

    if (pkg.year != null) {
      const existingPackages = await UserPackage.find({ user: req.user._id, status: 'active' }).populate('package').lean();

      for (const ex of existingPackages) {
        if (!ex?.package) continue;
        if (isFreeTrialPackage(ex.package)) continue;

        const existingType = String(ex.package.type || '');
        const existingYear = ex.package.year;

        if (existingYear !== pkg.year) continue;

        if (existingType === pkg.type) {
          return res.status(400).json({ message: 'You already have this package active.' });
        }

        const isFullPkg = existingType === 'year_full' || existingType === 'dow_kmu_full_year';

        if (isMasterProff && isFullPkg) {
          return res.status(400).json({ message: 'Your full-year package already includes Proff Buster for this year.' });
        }

        if (!isMasterProff && !existingType.includes('master_proff') && isFullPkg) {
          return res.status(400).json({ message: 'You already have a full-year package for this year.' });
        }

        if ((existingType === 'year_half_part1' || existingType === 'year_half_part2') && (pkg.type === 'year_full' || pkg.type === 'dow_kmu_full_year')) {
          return res.status(400).json({ message: 'Cannot switch/upgrade to full-year while a half-year package is active.' });
        }
      }
    }

    // Backend-calculated prices and discounts to guarantee financial integrity
    const pkgPrice = Number.isFinite(Number(pkg.price)) ? Number(pkg.price) : 0;
    const submittedAmount = Number(amount);
    const originalAmount = promoCodeInput ? pkgPrice : (Number.isFinite(submittedAmount) && submittedAmount >= 0 ? submittedAmount : pkgPrice);
    let discountAmount = 0;
    let finalAmount = Number.isFinite(originalAmount) ? originalAmount : 0;
    let appliedPromoId = null;
    let promoSnapshot = null;

    if (promoCodeInput) {
      const promo = await PromoCode.findOne({
        code: String(promoCodeInput).trim().toUpperCase(),
        deleted: { $ne: true },
      }).lean();

      if (promo && promo.isActive) {
        const now = new Date();

        if ((!promo.validFrom || now >= promo.validFrom) && (!promo.validTo || now <= promo.validTo)) {
          if (promo.usageLimit == null || (promo.usageCount || 0) < promo.usageLimit) {
            const discount = promo.discountType === 'fixed'
              ? Math.min(promo.discountValue, originalAmount)
              : (originalAmount * promo.discountValue) / 100;

            discountAmount = discount;
            finalAmount = Math.max(0, originalAmount - discount);
            appliedPromoId = promo._id;
            promoSnapshot = {
              code: promo.code,
              discountType: promo.discountType,
              discountValue: promo.discountValue,
            };
          }
        }
      }
    }

    const packageSnapshot = {
      name: pkg.name,
      price: pkgPrice,
    };

    const parsedYear = parseOptionalNumber(year);
    const parsedPart = parseOptionalNumber(part);
    const academicDetails =
      institution != null || college != null || rollNumber != null || batch != null || parsedYear !== undefined || parsedPart !== undefined
        ? {
          institution: institution?.trim?.() || undefined,
          college: college?.trim?.() || undefined,
          rollNumber: rollNumber?.trim?.() || undefined,
          batch: batch?.trim?.() || undefined,
          year: parsedYear,
          part: parsedPart,
        }
        : undefined;

    const pad = (n, len = 4) => String(n).padStart(len, '0');
    const now = new Date();
    const ymd = `${now.getFullYear()}${pad(now.getMonth() + 1, 2)}${pad(now.getDate(), 2)}`;
    const counterKey = `MBH-${ymd}`;

    let seq;
    try {
      const counterDoc = await Counter.findOneAndUpdate(
        { key: counterKey },
        { $inc: { seq: 1 } },
        { upsert: true, new: true }
      );
      seq = counterDoc?.seq || 1;
    } catch (counterErr) {
      console.warn('[Payment Counter Fallback]', counterErr?.message || counterErr);
      seq = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
    }

    const subscriptionId = `MBH-${ymd}-${pad(seq, 4)}`;

    const payment = await Payment.create({
      user: req.user._id,
      package: packageId,
      amount: finalAmount,
      originalAmount: appliedPromoId ? originalAmount : undefined,
      discountAmount: appliedPromoId ? discountAmount : 0,
      promoCode: appliedPromoId,
      promoCodeSnapshot: appliedPromoId ? promoSnapshot : undefined,
      packageSnapshot,
      receiptUrl,
      subscriptionId,
      status: 'pending',
      ...(academicDetails && { academicDetails }),
    });

    // NOTE: PromoCode usageCount is NOT incremented here.
    // It is ONLY incremented when the payment is confirmed and approved by admin.

    if (req.user?.email) {
      await sendPaymentReceived(req.user.email, req.user.name || 'Student', subscriptionId).catch((emailErr) => {
        console.error('[Payment Received Email Error]', emailErr?.message || emailErr);
      });
    }

    const populated = await Payment.findById(payment._id)
      .populate('package')
      .populate('promoCode')
      .lean();

    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

export const list = async (req, res, next) => {
  try {
    if (req.user.role === 'admin') {
      return res.status(403).json({ message: 'Access denied. Revenue and payments are only available to super admin.' });
    }

    const { page, limit, skip, search, sortBy, sortOrder } = parsePaginationParams(req.query, 10, 100);

    const filter = req.user.role === 'superadmin' ? {} : { user: req.user._id };

    // Filter by status (pending, approved, rejected)
    if (req.query.status && ['pending', 'approved', 'rejected'].includes(req.query.status)) {
      filter.status = req.query.status;
    }

    // Filter by package if specified
    if (req.query.packageId) {
      filter.package = req.query.packageId;
    }

    // Filter by program if specified
    const programId = req.query.programId || req.query.program;
    if (programId && programId !== 'all') {
      let progDoc = null;
      if (mongoose.Types.ObjectId.isValid(programId)) {
        progDoc = await Program.findById(programId).select('_id code name').lean();
      } else {
        progDoc = await Program.findOne({
          $or: [{ code: new RegExp(`^${escapeRegex(programId)}$`, 'i') }, { name: new RegExp(`^${escapeRegex(programId)}$`, 'i') }],
          deleted: { $ne: true },
        }).select('_id code name').lean();
      }

      const pId = progDoc?._id || (mongoose.Types.ObjectId.isValid(programId) ? programId : null);
      const pName = progDoc?.code || progDoc?.name || programId;

      const userConditions = [
        ...(pId ? [{ program: pId }, { 'academicDetails.programId': pId }] : []),
        ...(pName ? [{ 'academicDetails.programName': new RegExp(`^${escapeRegex(pName)}$`, 'i') }] : []),
      ];

      const [matchingProgUsers, matchingProgPackages] = await Promise.all([
        User.find({
          deleted: { $ne: true },
          $or: userConditions.length ? userConditions : [{ _id: null }],
        }).select('_id').lean(),
        Package.find({
          deleted: { $ne: true },
          ...(pId ? { program: pId } : {}),
        }).select('_id').lean(),
      ]);

      const progUserIds = matchingProgUsers.map((u) => u._id);
      const progPackageIds = matchingProgPackages.map((p) => p._id);

      const progFilterClause = {
        $or: [
          ...(progUserIds.length ? [{ user: { $in: progUserIds } }] : []),
          ...(progPackageIds.length ? [{ package: { $in: progPackageIds } }] : []),
        ],
      };

      if (!progUserIds.length && !progPackageIds.length) {
        filter._id = { $in: [] }; // No payments match this program
      } else {
        if (filter.$or) {
          filter.$and = (filter.$and || []).concat([{ $or: filter.$or }, progFilterClause]);
          delete filter.$or;
        } else {
          Object.assign(filter, progFilterClause);
        }
      }
    }

    // Server-side search across user name, user email, subscriptionId, and package name
    if (search) {
      const safeSearch = escapeRegex(search);
      const regex = new RegExp(safeSearch, 'i');

      const [matchingUsers, matchingPackages] = await Promise.all([
        User.find({
          $or: [{ name: regex }, { email: regex }],
        })
          .select('_id')
          .lean(),
        Package.find({
          name: regex,
        })
          .select('_id')
          .lean(),
      ]);

      const userIds = matchingUsers.map((u) => u._id);
      const packageIds = matchingPackages.map((p) => p._id);

      filter.$or = [
        { subscriptionId: regex },
        ...(userIds.length > 0 ? [{ user: { $in: userIds } }] : []),
        ...(packageIds.length > 0 ? [{ package: { $in: packageIds } }] : []),
      ];
    }

    // Sorting
    let sort = { createdAt: -1 };
    if (sortBy === 'program') {
      sort = { package: sortOrder, createdAt: -1 };
    } else if (sortBy && ['createdAt', 'amount', 'status'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    const [payments, total, totalRevenueAgg, pendingCount] = await Promise.all([
      Payment.find(filter)
        .populate({
          path: 'user',
          select: 'name email contact college university program academicDetails',
          populate: { path: 'program', select: 'name code _id' }
        })
        .populate({
          path: 'package',
          populate: { path: 'program', select: 'name code _id' }
        })
        .populate('promoCode', 'code discountType discountValue')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Payment.countDocuments(filter),
      req.user.role === 'superadmin'
        ? Payment.aggregate([
          { $match: { status: 'approved' } },
          { $group: { _id: null, total: { $sum: '$amount' } } },
        ])
        : Promise.resolve([]),
      req.user.role === 'superadmin'
        ? Payment.countDocuments({ status: 'pending' })
        : Promise.resolve(0),
    ]);

    const totalRevenue = totalRevenueAgg[0]?.total || 0;

    res.json(
      buildPaginationResponse({
        data: payments,
        total,
        page,
        limit,
        extra: {
          payments, // backward compatibility for consumers expecting response.payments
          totalRevenue,
          pendingCount,
        },
      })
    );
  } catch (err) {
    next(err);
  }
};

export const verify = async (req, res, next) => {
  try {
    const { status, rejectionReason } = req.body;

    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'status must be approved or rejected' });
    }

    const payment = await Payment.findById(req.params.id)
      .populate('user')
      .populate('package');

    if (!payment) return res.status(404).json({ message: 'Payment not found' });

    if (payment.status !== 'pending') {
      return res.status(400).json({ message: 'Payment already processed' });
    }

    payment.status = status;
    payment.verifiedBy = req.user._id;
    payment.verifiedAt = new Date();

    if (status === 'rejected') {
      payment.rejectionReason = rejectionReason || '';
    }

    await payment.save();

    if (status === 'approved') {
      const pkg = payment.package;

      if (pkg?.year != null) {
        const existingPackages = await UserPackage.find({ user: payment.user._id, status: 'active' }).populate('package').lean();

        for (const ex of existingPackages) {
          if (!ex?.package) continue;

          const existingType = ex.package.type;
          const existingYear = ex.package.year;

          if (existingYear !== pkg.year) continue;

          if (existingType === pkg.type) {
            return res.status(400).json({ message: 'User already has this package active.' });
          }

          if (existingType === 'year_full' || existingType === 'dow_kmu_full_year') {
            return res.status(400).json({ message: 'User already has a full-year package for this year.' });
          }

          if ((existingType === 'year_half_part1' || existingType === 'year_half_part2') && (pkg.type === 'year_full' || pkg.type === 'dow_kmu_full_year')) {
            return res.status(400).json({
              message: 'Cannot switch/upgrade to full-year while a half-year package is active for this user.',
            });
          }
        }
      }

        if (pkg && !isFreeTrialPackage(pkg)) {
          const existingUserPackages = await UserPackage.find({ user: payment.user._id, status: 'active' }).populate('package').lean();

          const freeTrialsToRemove = existingUserPackages.filter(
              (up) => up.package && isFreeTrialPackage(up.package)
        );

if (freeTrialsToRemove.length > 0) {
  await UserPackage.deleteMany({
    _id: { $in: freeTrialsToRemove.map((up) => up._id) },
  });
}
      }

await UserPackage.create({
  user: payment.user._id,
  package: payment.package._id,
  status: 'active',
  approvedAt: new Date(),
});

const paymentPkg = await Package.findById(payment.package._id).populate('plan').lean();

let plan = paymentPkg?.plan;

if (!plan && paymentPkg) {
  if (paymentPkg.type === 'master_proff') {
    plan = await Plan.findOne({ planKey: 'master-proff' }).lean();
  } else {
    plan = await Plan.findOne({
      year: paymentPkg.year,
      part: paymentPkg.part,
      type: paymentPkg.type,
    }).lean();
  }
}

const user = await User.findById(payment.user._id);

if (plan) {
  user.activePlanId = plan._id;
}

if (!user.isVerified) {
  user.isVerified = true;
  await sendAccountVerified(user.email, user.name);
}

await user.save();

// Track promo code purchase after successful payment and confirmed package activation
if (payment.promoCode) {
  const promo = await PromoCode.findById(payment.promoCode);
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

  // Record historical snapshot idempotently to prevent duplicate records
  await PromoCodePurchase.findOneAndUpdate(
    { payment: payment._id },
    {
      $set: {
        promoCode: payment.promoCode,
        promoCodeString,
        discountType,
        discountValue,
        user: payment.user._id,
        userName: payment.user.name || 'Student',
        userEmail: payment.user.email || '',
        package: pkg?._id || payment.package,
        packageName: payment.packageSnapshot?.name || pkg?.name || 'Package',
        originalPrice,
        discountAmount,
        finalAmount,
        transactionId: payment.subscriptionId || String(payment._id),
        purchaseDate: payment.verifiedAt || new Date(),
        paymentStatus: 'successful',
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // Increment promo code usage count atomically on successful activation
  await PromoCode.findByIdAndUpdate(payment.promoCode, {
    $inc: { usageCount: 1 },
  });
}

await sendPaymentApproved(payment.user.email, payment.user.name, payment.subscriptionId);
    } else {
  await sendPaymentRejected(payment.user.email, payment.user.name, rejectionReason);
}

const updated = await Payment.findById(payment._id)
  .populate({
    path: 'user',
    select: 'name email program academicDetails',
    populate: { path: 'program', select: 'name code' },
  })
  .populate({
    path: 'package',
    populate: { path: 'program', select: 'name code' },
  })
  .populate('promoCode');

res.json(updated);
  } catch (err) {
  next(err);
}
};

// Admin refund handling
export const refund = async (req, res, next) => {
  try {
    const { reason } = req.body;
    const payment = await Payment.findById(req.params.id)
      .populate('user')
      .populate('package');

    if (!payment) return res.status(404).json({ message: 'Payment not found' });

    if (payment.status !== 'approved') {
      return res.status(400).json({ message: 'Only approved payments can be refunded' });
    }

    payment.status = 'refunded';
    payment.refundedAt = new Date();
    payment.refundReason = reason || 'Admin refund';
    await payment.save();

    // Deactivate user package
    await UserPackage.updateMany(
      { user: payment.user._id, package: payment.package._id, status: 'active' },
      { status: 'expired' }
    );

    // Update promo purchase record if one exists
    if (payment.promoCode) {
      await PromoCodePurchase.findOneAndUpdate(
        { payment: payment._id },
        {
          $set: {
            paymentStatus: 'refunded',
            refundedAt: new Date(),
            refundReason: reason || 'Admin refund',
          },
        }
      );

      // Decrement promo code usage
      await PromoCode.findByIdAndUpdate(payment.promoCode, {
        $inc: { usageCount: -1 },
      });
    }

    const updated = await Payment.findById(payment._id)
      .populate({
        path: 'user',
        select: 'name email program academicDetails',
        populate: { path: 'program', select: 'name code' },
      })
      .populate({
        path: 'package',
        populate: { path: 'program', select: 'name code' },
      })
      .populate('promoCode');

    res.json({ message: 'Payment refunded successfully', payment: updated });
  } catch (err) {
    next(err);
  }
};
