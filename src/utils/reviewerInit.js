import { User } from '../models/User.js';
import { Package } from '../models/Package.js';
import { UserPackage } from '../models/UserPackage.js';
import { Year } from '../models/Year.js';
import { getReviewerEmail } from './access.js';
import { normalizeEmail } from './emailNormalizer.js';

let isInitialized = false;

export const REVIEWER_ACCOUNTS = [
  {
    name: 'MedEase Google Play Reviewer Account',
    getEmail: () => getReviewerEmail(),
    university: 'Google Play Store Review',
    college: 'App Certification Center',
  },
  {
    name: 'MedEase App Store Reviewer Account',
    getEmail: () => normalizeEmail(process.env.APP_REVIEWER_EMAIL || 'appstorereview@medeasebyheal.com'),
    university: 'Apple App Store Review',
    college: 'App Certification Center',
  },
];

/**
 * Ensures the dedicated reviewer accounts (Google Play and App Store) exist,
 * are verified, not blocked, have the isReviewer flag enabled,
 * and have active UserPackage assignments covering all curriculum modules.
 *
 * @param {boolean} force - If true, bypasses the isInitialized guard to allow manual re-seeding.
 */
export const ensureReviewerAccount = async (force = false) => {
  if (isInitialized && !force) {
    return {
      success: true,
      message: 'Reviewer accounts are already initialized.',
      accounts: [],
    };
  }

  try {
    const reviewerPassword = process.env.REVIEWER_PASSWORD || 'MedEase#Review2026!';

    // Ensure Year ordering in database
    await Promise.all([
      Year.updateOne({ name: 'First Year' }, { $set: { order: 1 } }),
      Year.updateOne({ name: 'Second Year' }, { $set: { order: 2 } }),
      Year.updateOne({ name: 'Third Year' }, { $set: { order: 3 } }),
    ]).catch(() => {});

    const targetPackages = await Package.find({
      $or: [
        { name: { $in: ['MS-1 Full Year', 'MS-2 Full Year', 'MS-3 Full Year', 'MS 1 part 1 dow kmu'] } },
        { type: 'year_full' },
      ],
      deleted: { $ne: true },
    });

    const farFuture = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000);
    const summary = [];

    for (const accConfig of REVIEWER_ACCOUNTS) {
      const email = accConfig.getEmail();
      let user = await User.findOne({ email }).select('+password');
      let created = false;

      if (!user) {
        user = new User({
          name: accConfig.name,
          email,
          password: reviewerPassword,
          role: 'student',
          isVerified: true,
          isBlocked: false,
          isReviewer: true,
          university: accConfig.university,
          college: accConfig.college,
          academicDetails: {
            institution: accConfig.university,
            year: 2026,
            batch: 'Testing Batch',
          },
          studyStreakDays: 1,
          studyStreakLastDate: new Date(),
          studyStreakGoal: 30,
        });
        await user.save();
        created = true;
        console.log(`[ReviewerAccount] Created reviewer account: ${email}`);
      } else {
        let modified = false;
        if (user.name !== accConfig.name) {
          user.name = accConfig.name;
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
        if (user.university !== accConfig.university) {
          user.university = accConfig.university;
          modified = true;
        }
        if (user.college !== accConfig.college) {
          user.college = accConfig.college;
          modified = true;
        }
        const matches = await user.comparePassword(reviewerPassword);
        if (!matches && !user.password?.startsWith('$2a$12$uOuxs9nwNtSlDNVDqIBOquwENnfLoBdmueHvo6pEwkNOY.5GEkBEm')) {
          user.password = reviewerPassword;
          modified = true;
        }
        if (modified) {
          await user.save();
          console.log(`[ReviewerAccount] Ensured credentials for reviewer account: ${email}`);
        }
      }

      // Provision active packages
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

      summary.push({
        name: accConfig.name,
        email,
        id: user._id,
        created,
        packagesAssigned: targetPackages.length,
        newPackagesAssigned: assignedCount,
      });

      if (assignedCount > 0) {
        console.log(`[ReviewerAccount] Provisioned ${assignedCount} active packages for ${email}`);
      }
    }

    isInitialized = true;
    return {
      success: true,
      message: 'Reviewer accounts (App Store & Google Play) created/verified with full package access.',
      accounts: summary,
    };
  } catch (err) {
    console.error('[ReviewerAccount] Error ensuring reviewer account:', err.message);
    throw err;
  }
};
