import { User } from '../models/User.js';
import { getReviewerEmail } from './access.js';

let isInitialized = false;

/**
 * Ensures the dedicated Google Play reviewer account exists, is verified,
 * not blocked, has the isReviewer flag enabled, and has the correct password.
 */
export const ensureReviewerAccount = async () => {
  if (isInitialized) return;
  try {
    const reviewerEmail = getReviewerEmail();
    const reviewerPassword = process.env.REVIEWER_PASSWORD || 'MedEase#Review2026!';

    let user = await User.findOne({ email: reviewerEmail }).select('+password');

    if (!user) {
      user = new User({
        name: 'Google Play Reviewer',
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
    isInitialized = true;
  } catch (err) {
    console.error('[ReviewerAccount] Error ensuring reviewer account:', err.message);
  }
};
