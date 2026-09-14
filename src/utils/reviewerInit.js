import { User } from '../models/User.js';
import { Package } from '../models/Package.js';
import { UserPackage } from '../models/UserPackage.js';
import { Year } from '../models/Year.js';
import { getReviewerEmail } from './access.js';

let isInitialized = false;

/**
 * Ensures the dedicated Google Play reviewer account exists, is verified,
 * not blocked, has the isReviewer flag enabled, has the correct password,
 * and has active UserPackage assignments covering all curriculum modules.
 */
export const ensureReviewerAccount = async () => {
  if (isInitialized) return;
  try {
    const reviewerEmail = getReviewerEmail();
    const reviewerPassword = process.env.REVIEWER_PASSWORD || 'MedEase#Review2026!';

    let user = await User.findOne({ email: reviewerEmail }).select('+password');

    if (!user) {
      user = new User({
        name: 'MedEase Google Play Reviewer Account',
        email: reviewerEmail,
        password: reviewerPassword,
        role: 'student',
        isVerified: true,
        isBlocked: false,
        isReviewer: true,
        university: 'Google Play Store Review',
        college: 'App Certification Center',
      });
      await user.save();
      console.log(`[ReviewerAccount] Created Google Play reviewer account: ${reviewerEmail}`);
    } else {
      let modified = false;
      if (user.name !== 'MedEase Google Play Reviewer Account') {
        user.name = 'MedEase Google Play Reviewer Account';
        modified = true;
      }
      if (!user.isVerified) {
        user.isVerified = true;
        modified = true;
      }
      if (!user.isReviewer) {
        user.isReviewer = true;
        modified = true;
      }
      if (user.isBlocked) {
        user.isBlocked = false;
        modified = true;
      }
      const matches = await user.comparePassword(reviewerPassword);
      if (!matches) {
        user.password = reviewerPassword; // triggers pre('save') hash
        modified = true;
      }
      if (modified) {
        await user.save();
        console.log(`[ReviewerAccount] Ensured credentials for Google Play reviewer account: ${reviewerEmail}`);
      }
    }

    // Ensure Year ordering in database
    await Promise.all([
      Year.updateOne({ name: 'First Year' }, { $set: { order: 1 } }),
      Year.updateOne({ name: 'Second Year' }, { $set: { order: 2 } }),
      Year.updateOne({ name: 'Third Year' }, { $set: { order: 3 } }),
    ]).catch(() => {});

    // Ensure reviewer has active UserPackages covering all modules
    const targetPackages = await Package.find({
      $or: [
        { name: { $in: ['MS-1 Full Year', 'MS-2 Full Year', 'MS-3 Full Year', 'MS 1 part 1 dow kmu'] } },
        { type: 'year_full' }
      ],
      deleted: { $ne: true }
    });

    const farFuture = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000);
    let assignedCount = 0;

    for (const pkg of targetPackages) {
      const existing = await UserPackage.findOne({
        user: user._id,
        package: pkg._id,
      });

      if (!existing) {
        await UserPackage.create({
          user: user._id,
          package: pkg._id,
          status: 'active',
          approvedAt: new Date(),
          expiresAt: farFuture,
        });
        assignedCount += 1;
      } else if (existing.status !== 'active' || (existing.expiresAt && existing.expiresAt < new Date())) {
        existing.status = 'active';
        existing.expiresAt = farFuture;
        await existing.save();
        assignedCount += 1;
      }
    }

    if (assignedCount > 0) {
      console.log(`[ReviewerAccount] Provisioned ${assignedCount} active packages for ${reviewerEmail}`);
    }

    isInitialized = true;
  } catch (err) {
    console.error('[ReviewerAccount] Error ensuring reviewer account:', err.message);
  }
};
