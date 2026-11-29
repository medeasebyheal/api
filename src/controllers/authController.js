import { Program } from '../models/Program.js';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { User } from '../models/User.js';
import { UserPackage } from '../models/UserPackage.js';
import { Plan } from '../models/Plan.js';
import { Package } from '../models/Package.js';
import { OtpVerification } from '../models/OtpVerification.js';
import { sendRegistrationConfirmation, sendOtpVerification, sendEmail, wrapEmailHtml } from '../utils/email.js';
import { uploadBufferToR2, deleteR2Object } from '../config/r2.js';
import { Session } from '../models/Session.js';
import { PasswordResetToken } from '../models/PasswordResetToken.js';
import { PasswordResetOtp } from '../models/PasswordResetOtp.js';
import { Bookmark } from '../models/Bookmark.js';
import { CompletedTopic } from '../models/CompletedTopic.js';
import { ContentVisit } from '../models/ContentVisit.js';
import { CustomTest } from '../models/CustomTest.js';
import { FounderPostRead } from '../models/FounderPostRead.js';
import { McqAttempt } from '../models/McqAttempt.js';
import { McqReport } from '../models/McqReport.js';
import { OspeAttempt } from '../models/OspeAttempt.js';
import { Payment } from '../models/Payment.js';
import { TopicAttempt } from '../models/TopicAttempt.js';
import { sendPasswordResetEmail, sendPasswordResetOtpEmail } from '../utils/email.js';
import { getReviewerEmail, getReviewerEmails } from '../utils/access.js';
import { ensureReviewerAccount } from '../utils/reviewerInit.js';
import { normalizeEmail, getLegacyDotlessGmailVariant } from '../utils/emailNormalizer.js';
import { extractDeviceContext, verifySessionDeviceMatch } from '../utils/device.js';
import {
  activateUserTrial,
  parseAcademicYear,
  getUserFreeTrialStatus,
  getEligibleTrialModuleForYear,
  getEligibleTrialModuleForUser,
} from '../config/freeTrial.js';

const signToken = (userId, sid, dfp) => {
  const payload = sid ? { userId, sid } : { userId };
  if (dfp) payload.dfp = dfp;
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
};

/**
 * Persists or updates verified device metadata on the user document.
 * Must ONLY be called after successful OTP/2FA code verification.
 */
async function upsertVerifiedDeviceRecord(user, deviceContext) {
  if (!user || !deviceContext?.deviceId) return;
  const now = new Date();
  const deviceName = deviceContext.deviceName || 'Browser';
  const platform = deviceContext.deviceMeta?.platform || '';
  const os = deviceContext.deviceMeta?.os || '';
  const browser = deviceContext.deviceMeta?.browser || '';
  const modelName = deviceContext.deviceMeta?.modelName || '';

  user.trustedDevices = user.trustedDevices || [];
  const existing = user.trustedDevices.find((d) => d.deviceId === deviceContext.deviceId);
  if (existing) {
    existing.name = deviceName || existing.name;
    existing.fingerprint = deviceContext.deviceFingerprint || existing.fingerprint;
    existing.platform = platform || existing.platform;
    existing.os = os || existing.os;
    existing.browser = browser || existing.browser;
    existing.modelName = modelName || existing.modelName;
    existing.verifiedAt = now;
    existing.lastUsedAt = now;
  } else {
    user.trustedDevices.push({
      deviceId: deviceContext.deviceId,
      name: deviceName,
      fingerprint: deviceContext.deviceFingerprint,
      platform,
      os,
      browser,
      modelName,
      verifiedAt: now,
      lastUsedAt: now,
    });
  }
  await user.save();
}

function generateOtp(length = 6) {
  const digits = '0123456789';
  let otp = '';
  for (let i = 0; i < length; i++) {
    otp += digits[crypto.randomInt(0, digits.length)];
  }
  return otp;
}

export const register = async (req, res, next) => {
  try {
    const { name, password, contact, university, college, academicYear, year, academicDetails } = req.body;
    const email = normalizeEmail(req.body.email);
    // basic server-side validation
    if (!name || !String(name).trim()) return res.status(400).json({ message: 'Full name is required' });
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ message: 'A valid email is required' });
    if (!contact || String(contact).replace(/\D/g, '').length < 10) return res.status(400).json({ message: 'A valid contact number is required' });
    if (!university || !String(university).trim()) return res.status(400).json({ message: 'University is required' });
    const parsedYear = parseAcademicYear(academicYear ?? year ?? academicDetails?.year);
    if (!parsedYear || parsedYear < 1 || parsedYear > 5) {
      return res.status(400).json({ message: 'A valid academic year (First Year, Second Year, Third Year, Fourth Year, or Fifth Year) is required' });
    }
    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ message: 'Email already registered' });
    }

    const otp = generateOtp(6);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await OtpVerification.deleteMany({ email });
    await OtpVerification.create({ email, otp, expiresAt });
    const otpResult = await sendOtpVerification(email, otp, name);
    if (!otpResult.sent) {
      console.error('[REGISTER OTP EMAIL ERROR]', otpResult.error);
      return res.status(500).json({
        message: `Failed to send verification code email: ${otpResult.error || 'Email service error'}. Please verify GMAIL_USER and GMAIL_APP_PASSWORD in production environment.`
      });
    }
    res.status(200).json({
      pendingVerification: true,
      email,
      message: 'Verification code sent to your email',
    });
  } catch (err) {
    next(err);
  }
};

export const verifyOtp = async (req, res, next) => {
  try {
    const { otp, name, password, contact, university, college, academicYear, year, academicDetails } = req.body;
    const email = normalizeEmail(req.body.email);
    if (!email || !otp) {
      return res.status(400).json({ message: 'Email and verification code are required' });
    }

    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ message: 'Email already registered' });
    }
    const record = await OtpVerification.findOne({ email, otp });
    if (!record) {
      return res.status(400).json({ message: 'Invalid or expired verification code' });
    }
    if (new Date() > record.expiresAt) {
      await OtpVerification.deleteOne({ _id: record._id });
      return res.status(400).json({ message: 'Verification code has expired' });
    }

    const parsedYear = parseAcademicYear(academicYear ?? year ?? academicDetails?.year);
    if (!parsedYear || parsedYear < 1 || parsedYear > 5) {
      return res.status(400).json({ message: 'A valid academic year (First Year, Second Year, Third Year, Fourth Year, or Fifth Year) is required' });
    }

    const { program } = req.body;
    let programDoc = null;
    const requestedProgramId = program || academicDetails?.programId;
    if (requestedProgramId) {
      programDoc = await Program.findOne({ _id: requestedProgramId, deleted: { $ne: true } });
    }
    if (!programDoc) {
      programDoc = await Program.findOne({ isDefault: true, deleted: { $ne: true } }) || await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
    }

    const mergedAcademicDetails = {
      ...(academicDetails || {}),
      year: parsedYear,
      programId: programDoc?._id || undefined,
      programName: programDoc?.name || programDoc?.code || undefined,
    };

    const user = await User.create({
      name,
      email,
      password,
      contact: contact || '',
      university,
      college,
      program: programDoc?._id || undefined,
      academicDetails: mergedAcademicDetails,
      role: 'student',
      isVerified: true,
    });
    await OtpVerification.deleteOne({ _id: record._id });

    // Try to assign free-trial packages.
    const freeTrialPlan = await Plan.findOne({ planKey: 'free-trial' }).catch(() => null);
    if (freeTrialPlan) {
      user.activePlanId = freeTrialPlan._id;
      await user.save();
    }

    try {
      await activateUserTrial(user._id, parsedYear);
    } catch (err) {
      // do not block registration on failures here
    }

    await sendRegistrationConfirmation(email, name).catch(() => { });

    const deviceContext = extractDeviceContext(req);
    if (deviceContext.deviceId) {
      await upsertVerifiedDeviceRecord(user, deviceContext).catch(() => { });
    }

    // Create a device-bound session for the newly registered student
    const session = await Session.create({
      user: user._id,
      userAgent: req.headers['user-agent'] || '',
      ip: req.ip,
      ...(deviceContext.deviceId ? { deviceId: deviceContext.deviceId } : {}),
      ...(deviceContext.deviceName ? { deviceName: deviceContext.deviceName } : {}),
      ...(deviceContext.deviceFingerprint ? { deviceFingerprint: deviceContext.deviceFingerprint } : {}),
      ...(deviceContext.deviceId ? { deviceMeta: deviceContext.deviceMeta } : {}),
      deviceBound: deviceContext.shouldBindStrict,
      verifiedAt: new Date(),
      lastSeen: new Date(),
    });
    const token = signToken(
      user._id,
      session._id,
      deviceContext.shouldBindStrict ? deviceContext.deviceFingerprint : null
    );
    const [u, packages] = await Promise.all([
      User.findById(user._id).select('-password').populate('program', 'name code durationYears').lean(),
      UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean(),
    ]);

    const cleanPackages = (packages || []).filter((up) => up && up.package);
    const uObj = u ? { ...u, packages: cleanPackages } : null;
    if (uObj) {
      uObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(uObj).catch(() => null);
    }

    res.status(201).json({
      token,
      user: uObj,
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    });
  } catch (err) {
    next(err);
  }
};

const HARDCODED_REVIEWER_ACCOUNTS = {
  'appstorereview@medeasebyheal.com': {
    name: 'MedEase App Store Reviewer Account',
    university: 'Apple App Store Review',
    college: 'App Certification Center',
  },
  'playreview@medeasebyheal.com': {
    name: 'MedEase Google Play Reviewer Account',
    university: 'Google Play Store Review',
    college: 'App Certification Center',
  },
};
const HARDCODED_REVIEWER_PASSWORD = 'MedEase#Review2026!';

const isHardcodedReviewerLogin = (cleanEmail, password) => {
  if (!HARDCODED_REVIEWER_ACCOUNTS[cleanEmail]) return false;
  if (password === HARDCODED_REVIEWER_PASSWORD) return true;
  if (process.env.REVIEWER_PASSWORD && password === process.env.REVIEWER_PASSWORD) return true;
  return false;
};

export const login = async (req, res, next) => {
  try {
    const { email, password, deviceId, deviceName } = req.body || {};

    if (!email || (typeof email === 'string' && !email.trim())) {
      return res.status(400).json({
        code: 'MISSING_EMAIL',
        message: 'Please enter your email address.',
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const cleanEmail = normalizeEmail(email);
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({
        code: 'INVALID_EMAIL',
        message: 'Please enter a valid email address.',
      });
    }

    if (!password || (typeof password === 'string' && !password.trim())) {
      return res.status(400).json({
        code: 'MISSING_PASSWORD',
        message: 'Please enter your password.',
      });
    }

    // Hardcoded App Store & Google Play reviewer fast-path:
    // Bypasses password hash, verification, blocked, and 2FA checks if email and password match.
    if (isHardcodedReviewerLogin(cleanEmail, password)) {
      const reviewerConfig = HARDCODED_REVIEWER_ACCOUNTS[cleanEmail];
      let reviewerUser = await User.findOne({ email: cleanEmail }).populate('program', 'name code durationYears');

      if (!reviewerUser) {
        try {
          await ensureReviewerAccount(true);
          reviewerUser = await User.findOne({ email: cleanEmail }).populate('program', 'name code durationYears');
        } catch (_) {
          // Fallback to direct creation below if ensureReviewerAccount fails
        }
      }

      if (!reviewerUser) {
        reviewerUser = await User.create({
          name: reviewerConfig.name,
          email: cleanEmail,
          password: HARDCODED_REVIEWER_PASSWORD,
          role: 'student',
          isVerified: true,
          isBlocked: false,
          isReviewer: true,
          university: reviewerConfig.university,
          college: reviewerConfig.college,
          academicDetails: {
            institution: reviewerConfig.university,
            year: 2026,
            batch: 'Testing Batch',
          },
          studyStreakDays: 1,
          studyStreakLastDate: new Date(),
          studyStreakGoal: 30,
        });
      } else if (!reviewerUser.isVerified || reviewerUser.isBlocked || !reviewerUser.isReviewer) {
        await User.updateOne(
          { _id: reviewerUser._id },
          { $set: { isVerified: true, isBlocked: false, isReviewer: true } }
        ).catch(() => { });
        reviewerUser.isVerified = true;
        reviewerUser.isBlocked = false;
        reviewerUser.isReviewer = true;
      }

      if (deviceId) {
        const isTrusted = (reviewerUser.trustedDevices || []).some(d => d.deviceId === deviceId);
        if (!isTrusted) {
          User.updateOne(
            { _id: reviewerUser._id },
            { $push: { trustedDevices: { deviceId, name: deviceName || 'App Review Device', lastUsedAt: new Date() } } }
          ).catch(() => { });
        }
      }

      const [session, packages] = await Promise.all([
        Session.create({
          user: reviewerUser._id,
          userAgent: req.headers['user-agent'] || '',
          ip: req.ip,
          deviceId: deviceId || 'unknown',
        }),
        UserPackage.find({ user: reviewerUser._id, status: 'active' }).populate('package').lean(),
      ]);

      const token = signToken(reviewerUser._id, session._id);
      const uObj = reviewerUser.toObject ? reviewerUser.toObject() : { ...reviewerUser };
      delete uObj.password;
      uObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(uObj).catch(() => null);

      return res.json({
        token,
        user: { ...uObj, packages },
        expiresIn: process.env.JWT_EXPIRES_IN || '7d',
      });
    }

    let user = await User.findOne({ email: cleanEmail }).select('+password').populate('program', 'name code durationYears');
    let isLegacyDotlessMatch = false;

    // Approach 1: Self-healing fallback for existing Gmail accounts stored without dots
    if (!user) {
      const legacyVariant = getLegacyDotlessGmailVariant(cleanEmail);
      if (legacyVariant) {
        const fallbackUser = await User.findOne({ email: legacyVariant }).select('+password').populate('program', 'name code durationYears');
        if (fallbackUser) {
          user = fallbackUser;
          isLegacyDotlessMatch = true;
        }
      }
    }

    if (!user) {
      return res.status(404).json({
        code: 'EMAIL_NOT_FOUND',
        message: 'No account found with this email address. Please check your email or sign up.',
      });
    }

    if (user.isBlocked) {
      return res.status(403).json({
        code: 'ACCOUNT_BLOCKED',
        message: 'Your account is currently unavailable. Please contact support.',
      });
    }

    const reviewerEmails = getReviewerEmails();
    const isReviewer = Boolean(user.isReviewer === true || reviewerEmails.includes(normalizeEmail(user.email)));

    if (user.isVerified === false && !isReviewer) {
      return res.status(403).json({
        code: 'ACCOUNT_NOT_VERIFIED',
        message: 'Please verify your email address before logging in.',
      });
    }

    const match = await user.comparePassword(password);
    if (!match) {
      return res.status(401).json({
        code: 'INCORRECT_PASSWORD',
        message: 'Incorrect password. Please try again.',
      });
    }

    // If login succeeded via legacy dotless match, self-heal: migrate account to user's intended dotted email
    if (isLegacyDotlessMatch) {
      try {
        const collision = await User.findOne({ email: cleanEmail, _id: { $ne: user._id } });
        if (!collision) {
          await User.updateOne({ _id: user._id }, { $set: { email: cleanEmail } });
          user.email = cleanEmail;
          console.log(`[SELF-HEAL EMAIL] Account ${user._id} migrated from dotless to dotted: ${cleanEmail}`);
        }
      } catch (err) {
        console.warn('[SELF-HEAL EMAIL WARN] Failed to update email:', err.message);
      }
    }

    const deviceContext = extractDeviceContext(req);

    // ALWAYS REQUIRE EMAIL VERIFICATION CODE ON STUDENT LOGIN
    // Never auto-trust or skip OTP verification based on saved trustedDevices or omitted deviceId.
    // Skipped exclusively for dedicated Google Play reviewer account.
    if (user.role === 'student' && !isReviewer) {
      const otp = generateOtp(6);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      await OtpVerification.deleteMany({ email: user.email });
      await OtpVerification.create({ email: user.email, otp, expiresAt });
      const otpResult = await sendOtpVerification(user.email, otp, user.name);
      if (!otpResult.sent) {
        console.error('[2FA OTP EMAIL ERROR]', otpResult.error);
        return res.status(500).json({
          message: `Failed to send device verification email: ${otpResult.error || 'Email service error'}. Please verify GMAIL_USER and GMAIL_APP_PASSWORD (or set RESEND_API_KEY if hosting on Render free tier, which blocks outbound SMTP ports 25, 465, 587).`,
          error: otpResult.error
        });
      }

      return res.json({
        require2FA: true,
        email: user.email,
        message: 'Verification required. We sent a verification code to your email.'
      });
    }

    // Auto-record reviewer's device in trustedDevices so device records stay clean
    if (isReviewer && deviceContext.deviceId) {
      const isTrusted = (user.trustedDevices || []).some(d => d.deviceId === deviceContext.deviceId);
      if (!isTrusted) {
        User.updateOne(
          { _id: user._id },
          {
            $push: {
              trustedDevices: {
                deviceId: deviceContext.deviceId,
                name: deviceContext.deviceName || 'Google Play Review Device',
                fingerprint: deviceContext.deviceFingerprint,
                verifiedAt: new Date(),
                lastUsedAt: new Date(),
              }
            }
          }
        ).catch(() => { });
      }
    }

    // Parallelize Session creation and UserPackage lookup (Admins & Reviewer)
    const [session, packages] = await Promise.all([
      Session.create({
        user: user._id,
        userAgent: req.headers['user-agent'] || '',
        ip: req.ip,
        deviceId: deviceContext.deviceId || 'unknown',
        deviceName: deviceContext.deviceName || undefined,
        deviceFingerprint: deviceContext.deviceFingerprint || undefined,
        deviceMeta: deviceContext.deviceId ? deviceContext.deviceMeta : undefined,
        deviceBound: false,
        lastSeen: new Date(),
      }),
      UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean(),
    ]);

    const token = signToken(user._id, session._id);
    const uObj = user.toObject ? user.toObject() : user;
    delete uObj.password;
    uObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(uObj).catch(() => null);

    res.json({
      token,
      user: { ...uObj, packages },
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    });
  } catch (err) {
    console.error('[AUTH LOGIN ERROR]', err.message || err);
    return res.status(500).json({
      code: 'SERVER_ERROR',
      message: 'We’re unable to connect to the server right now. Please try again later.',
    });
  }
};

export const verifyLogin2FA = async (req, res, next) => {
  try {
    const { email, otp } = req.body || {};
    const deviceContext = extractDeviceContext(req);
    const deviceId = deviceContext.deviceId;
    const cleanOtp = otp != null ? String(otp).trim() : '';

    if (!email || !cleanOtp || !deviceId) {
      return res.status(400).json({ message: 'Email, OTP and deviceId are required' });
    }
    const cleanEmail = normalizeEmail(email);

    let user = await User.findOne({ email: cleanEmail }).populate('program', 'name code durationYears');
    let lookupEmail = cleanEmail;
    let isLegacyDotlessMatch = false;

    if (!user) {
      const legacyVariant = getLegacyDotlessGmailVariant(cleanEmail);
      if (legacyVariant) {
        user = await User.findOne({ email: legacyVariant }).populate('program', 'name code durationYears');
        if (user) {
          lookupEmail = legacyVariant;
          isLegacyDotlessMatch = true;
        }
      }
    }

    if (!user || user.deleted) return res.status(404).json({ message: 'User not found' });
    if (user.isBlocked) {
      return res.status(403).json({
        code: 'ACCOUNT_BLOCKED',
        message: 'Your account is currently unavailable. Please contact support.',
      });
    }

    const emailQuery = isLegacyDotlessMatch ? { $in: [cleanEmail, lookupEmail] } : cleanEmail;
    const record = await OtpVerification.findOneAndDelete({ email: emailQuery, otp: cleanOtp });

    if (!record || new Date() > record.expiresAt) {
      return res.status(400).json({ message: 'Invalid or expired verification code' });
    }

    if (isLegacyDotlessMatch) {
      try {
        const collision = await User.findOne({ email: cleanEmail, _id: { $ne: user._id } });
        if (!collision) {
          await User.updateOne({ _id: user._id }, { $set: { email: cleanEmail } });
          user.email = cleanEmail;
        }
      } catch (err) {
        console.warn('[SELF-HEAL 2FA WARN] Failed to update email:', err.message);
      }
    }

    const reviewerEmail = getReviewerEmail();
    const isReviewer = Boolean(user.isReviewer === true || normalizeEmail(user.email) === reviewerEmail);

    // Invalidate previous student sessions strictly BEFORE creating the new device-bound session
    if (user.role === 'student' && !isReviewer) {
      await Session.updateMany({ user: user._id, valid: true }, { $set: { valid: false } });
    }

    // Save or update device information ONLY after successful OTP verification
    await upsertVerifiedDeviceRecord(user, deviceContext);

    const minVerifiedMs = user.deviceTrustRevokedAt ? new Date(user.deviceTrustRevokedAt).getTime() + 1 : 0;
    const verifiedAt = new Date(Math.max(Date.now(), minVerifiedMs));

    const [session, packages] = await Promise.all([
      Session.create({
        user: user._id,
        userAgent: req.headers['user-agent'] || '',
        ip: req.ip,
        deviceId: deviceContext.deviceId,
        deviceName: deviceContext.deviceName || 'Browser',
        deviceFingerprint: deviceContext.deviceFingerprint,
        deviceMeta: deviceContext.deviceMeta,
        deviceBound: deviceContext.shouldBindStrict,
        verifiedAt,
        lastSeen: verifiedAt,
      }),
      UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean(),
    ]);

    const token = signToken(
      user._id,
      session._id,
      deviceContext.shouldBindStrict ? deviceContext.deviceFingerprint : null
    );
    const uObj = user.toObject ? user.toObject() : user;
    delete uObj.password;
    uObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(uObj).catch(() => null);

    res.json({
      token,
      user: { ...uObj, packages },
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    });
  } catch (err) {
    next(err);
  }
};

export const refreshToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null) || req.body?.token;

    if (!token) {
      return res.status(401).json({ message: 'Token required for refresh' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
    } catch (jwtErr) {
      return res.status(401).json({ message: 'Invalid token' });
    }

    if (!decoded.sid || !decoded.userId) {
      return res.status(401).json({ message: 'Session identifier missing' });
    }

    const [user, session] = await Promise.all([
      User.findById(decoded.userId).select('-password').populate('program', 'name code durationYears').lean(),
      Session.findById(decoded.sid).lean().catch(() => null),
    ]);

    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }
    if (user.isBlocked) {
      return res.status(401).json({ message: 'Account blocked' });
    }
    if (!session || !session.valid || String(session.user) !== String(decoded.userId)) {
      return res.status(401).json({ code: 'SESSION_INVALID', message: 'Session invalid or revoked' });
    }

    // Enforce maximum session lifetime (30 days)
    const MAX_SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
    if (session.createdAt && Date.now() - new Date(session.createdAt).getTime() > MAX_SESSION_LIFETIME_MS) {
      await Session.updateOne({ _id: session._id }, { $set: { valid: false } }).catch(() => { });
      return res.status(401).json({ code: 'SESSION_EXPIRED', message: 'Session expired. Please log in again.' });
    }

    const reviewerEmails = getReviewerEmails();
    const isReviewer = Boolean(user.isReviewer === true || reviewerEmails.includes(normalizeEmail(user.email)));

    let boundFingerprint = session.deviceBound ? session.deviceFingerprint : null;
    if (user.role === 'student' && !isReviewer) {
      const deviceCheck = verifySessionDeviceMatch(req, session, decoded, user);
      if (!deviceCheck.valid) {
        return res.status(401).json({
          code: deviceCheck.code || 'DEVICE_MISMATCH',
          message: deviceCheck.message || 'Device verification required. Please log in again on this device.',
        });
      }

      if (deviceCheck.shouldBindFingerprint && deviceCheck.reqDevice?.deviceFingerprint) {
        boundFingerprint = deviceCheck.reqDevice.deviceFingerprint;
        Session.updateOne(
          { _id: session._id },
          {
            $set: {
              deviceBound: true,
              deviceFingerprint: boundFingerprint,
              deviceMeta: deviceCheck.reqDevice.deviceMeta,
              ...(deviceCheck.reqDevice.deviceName ? { deviceName: deviceCheck.reqDevice.deviceName } : {}),
              lastSeen: new Date(),
            },
          }
        ).catch(() => { });
      } else {
        Session.updateOne({ _id: session._id }, { $set: { lastSeen: new Date() } }).catch(() => { });
      }
    } else {
      Session.updateOne({ _id: session._id }, { $set: { lastSeen: new Date() } }).catch(() => { });
    }

    // Fetch user's active packages
    const packages = await UserPackage.find({ user: user._id, status: 'active' })
      .populate('package')
      .lean();

    const cleanPackages = (packages || []).filter((up) => up && up.package);

    const newToken = signToken(user._id, session._id, boundFingerprint);
    const uObj = user.toObject ? user.toObject() : user;
    delete uObj.password;
    uObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(uObj).catch(() => null);

    res.json({
      token: newToken,
      user: { ...uObj, packages: cleanPackages },
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    });
  } catch (err) {
    next(err);
  }
};

export const logout = async (req, res, next) => {
  try {
    const sid = req.session?._id || (req.user && req.user.currentSid);
    if (sid) {
      await Session.updateOne({ _id: sid }, { $set: { valid: false } }).catch(() => { });
    }
    res.json({ message: 'Logged out' });
  } catch (err) {
    next(err);
  }
};

const PASSWORD_RESET_OTP_MAX_ATTEMPTS = 5;

const hashResetSecret = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

const safeHexEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
};

export const forgotPassword = async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!email) return res.status(400).json({ message: 'Email is required' });

    const isOtpMode =
      req.body?.mode === 'otp' ||
      String(req.headers?.['x-client-platform'] || '').toLowerCase() === 'mobile';

    let user = await User.findOne({ email });
    if (!user) {
      const legacyVariant = getLegacyDotlessGmailVariant(email);
      if (legacyVariant) {
        user = await User.findOne({ email: legacyVariant });
      }
    }

    if (!user) {
      return res.json({
        message: isOtpMode
          ? 'If this email is registered, a 6-digit verification code has been sent.'
          : 'If this email exists, a password reset link has been sent',
      });
    }

    if (isOtpMode) {
      // Invalidate any previously generated OTPs for this user/email
      await PasswordResetOtp.deleteMany({ $or: [{ user: user._id }, { email: user.email }, { email }] });

      const otp = crypto.randomInt(100000, 1000000).toString();
      const otpHash = hashResetSecret(otp);
      const ttlMinutes = Number(process.env.PASSWORD_RESET_OTP_EXPIRES_MINUTES || 5);
      const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

      await PasswordResetOtp.create({
        user: user._id,
        email: normalizeEmail(user.email),
        otpHash,
        expiresAt,
      });

      const sendResult = await sendPasswordResetOtpEmail(user.email, otp, user.name).catch((err) => ({
        sent: false,
        error: err?.message || 'send failed',
      }));

      return res.json({
        message: 'If this email is registered, a 6-digit verification code has been sent.',
        sent: Boolean(sendResult?.sent),
      });
    }

    // Legacy web token-link flow
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetSecret(token);
    const expiresAt = new Date(Date.now() + (Number(process.env.PASSWORD_RESET_EXPIRES_MINUTES || 60) * 60 * 1000));
    await PasswordResetToken.create({ user: user._id, tokenHash, expiresAt });
    const sendResult = await sendPasswordResetEmail(user.email, token, user.name).catch((err) => ({
      sent: false,
      error: err?.message || 'send failed',
    }));
    res.json({ message: 'If this email exists, a password reset link has been sent', sent: Boolean(sendResult?.sent) });
  } catch (err) {
    next(err);
  }
};

export const verifyResetOtp = async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const otp = String(req.body?.otp || '').trim();
    if (!email || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        code: 'INVALID_INPUT',
        message: 'Valid email and 6-digit verification code are required.',
      });
    }

    const legacyVariant = getLegacyDotlessGmailVariant(email);
    const emailFilter = legacyVariant ? { $in: [email, legacyVariant] } : email;

    const record = await PasswordResetOtp.findOne({
      email: emailFilter,
      used: false,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!record) {
      return res.status(400).json({
        code: 'INVALID_OR_EXPIRED_OTP',
        message: 'Invalid or expired verification code.',
      });
    }

    if (record.attempts >= PASSWORD_RESET_OTP_MAX_ATTEMPTS) {
      record.used = true;
      await record.save();
      return res.status(429).json({
        code: 'OTP_ATTEMPTS_EXCEEDED',
        message: 'Too many incorrect attempts. Please request a new verification code.',
      });
    }

    const providedHash = hashResetSecret(otp);
    if (!safeHexEqual(record.otpHash, providedHash)) {
      record.attempts += 1;
      if (record.attempts >= PASSWORD_RESET_OTP_MAX_ATTEMPTS) {
        record.used = true;
      }
      await record.save();

      if (record.attempts >= PASSWORD_RESET_OTP_MAX_ATTEMPTS) {
        return res.status(429).json({
          code: 'OTP_ATTEMPTS_EXCEEDED',
          message: 'Too many incorrect attempts. Please request a new verification code.',
        });
      }

      return res.status(400).json({
        code: 'INVALID_OR_EXPIRED_OTP',
        message: 'Invalid or expired verification code.',
      });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    record.verified = true;
    record.resetTokenHash = hashResetSecret(resetToken);
    // Allow 10 minutes to complete the new password form after OTP verification
    record.expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await record.save();

    return res.json({
      verified: true,
      resetToken,
      message: 'Verification code confirmed.',
    });
  } catch (err) {
    next(err);
  }
};

export const resetPassword = async (req, res, next) => {
  try {
    const { token, resetToken, password } = req.body;
    const email = normalizeEmail(req.body.email);

    if (resetToken) {
      if (!email || !password) {
        return res.status(400).json({ message: 'Email, reset token, and new password are required' });
      }
      const legacyVariant = getLegacyDotlessGmailVariant(email);
      const emailFilter = legacyVariant ? { $in: [email, legacyVariant] } : email;
      const resetTokenHash = hashResetSecret(resetToken);

      const record = await PasswordResetOtp.findOne({
        email: emailFilter,
        resetTokenHash,
        verified: true,
        used: false,
        expiresAt: { $gt: new Date() },
      });

      if (!record) {
        return res.status(400).json({
          code: 'INVALID_OR_EXPIRED_RESET_TOKEN',
          message: 'Invalid or expired reset session. Please request a new verification code.',
        });
      }

      const user = await User.findById(record.user).select('+password');
      if (!user) return res.status(400).json({ message: 'Invalid or expired reset session.' });

      user.password = password;
      if (user.email !== email && legacyVariant && normalizeEmail(user.email) === legacyVariant) {
        user.email = email;
      }
      await user.save();

      // Invalidate this OTP/resetToken and any other pending reset records for this user
      record.used = true;
      await record.save();
      await PasswordResetOtp.deleteMany({ user: user._id }).catch(() => { });
      await Session.updateMany({ user: user._id }, { valid: false }).catch(() => { });

      return res.json({ message: 'Password reset successful' });
    }

    // Legacy web token-link flow
    if (!token || !email || !password) return res.status(400).json({ message: 'Token, email and new password are required' });
    const tokenHash = hashResetSecret(token);
    const record = await PasswordResetToken.findOne({ tokenHash, used: false, expiresAt: { $gt: new Date() } }).populate('user');

    const recordUserEmail = record?.user ? normalizeEmail(record.user.email) : '';
    const legacyVariant = getLegacyDotlessGmailVariant(email);
    const emailMatches = recordUserEmail === email || (legacyVariant && recordUserEmail === legacyVariant);

    if (!record || !record.user || !emailMatches) {
      return res.status(400).json({ message: 'Invalid or expired token' });
    }
    const user = await User.findById(record.user._id).select('+password');
    if (!user) return res.status(404).json({ message: 'User not found' });
    user.password = password;
    if (user.email !== email && legacyVariant && normalizeEmail(user.email) === legacyVariant) {
      user.email = email;
    }
    await user.save();
    record.used = true;
    await record.save();
    // invalidate all sessions for this user
    await Session.updateMany({ user: user._id }, { valid: false }).catch(() => { });
    res.json({ message: 'Password reset successful' });
  } catch (err) {
    next(err);
  }
};

export const me = async (req, res, next) => {
  try {
    const packages = await UserPackage.find({ user: req.user._id, status: 'active' })
      .populate('package')
      .lean();
    const cleanPackages = (packages || []).filter((up) => up && up.package);
    const userObj = { ...(req.user.toObject ? req.user.toObject() : req.user), packages: cleanPackages };
    userObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(userObj);
    // Always return fresh user data for /me to avoid 304 Not Modified for critical endpoints
    // and prevent stale cached responses in clients.
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.json({ user: userObj });
  } catch (err) {
    next(err);
  }
};

export const pingStreak = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const user = await User.findById(userId).populate('program', 'name code durationYears');
    if (!user) return res.status(404).json({ message: 'User not found' });

    const todayUTC = new Date();
    // normalize to UTC date (midnight)
    const today = new Date(Date.UTC(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth(), todayUTC.getUTCDate()));

    let last = user.studyStreakLastDate ? new Date(user.studyStreakLastDate) : null;
    let lastDateUTC = last
      ? new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate()))
      : null;

    if (lastDateUTC && lastDateUTC.getTime() === today.getTime()) {
      // already pinged today
      return res.json({
        studyStreakDays: user.studyStreakDays || 0,
        studyStreakGoal: user.studyStreakGoal || 30,
        message: 'Streak already recorded for today',
      });
    }

    // If last was yesterday -> increment, otherwise reset to 1
    const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    if (lastDateUTC && lastDateUTC.getTime() === yesterday.getTime()) {
      user.studyStreakDays = (user.studyStreakDays || 0) + 1;
    } else {
      user.studyStreakDays = 1;
    }
    user.studyStreakLastDate = today;
    if (!user.studyStreakGoal) user.studyStreakGoal = 30;
    await user.save();

    const packages = await UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean();
    // Re-read only the fields we need from the saved user instead of a second findById
    const uObj = user.toObject();
    delete uObj.password;
    uObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(uObj);
    res.json({
      message: 'Streak updated',
      studyStreakDays: uObj.studyStreakDays || 0,
      studyStreakGoal: uObj.studyStreakGoal || 30,
      user: { ...uObj, packages },
    });
  } catch (err) {
    next(err);
  }
};

export const updateProfile = async (req, res, next) => {
  try {
    const { name, contact, university, college, academicDetails, program } = req.body;

    const existingUser = await User.findById(req.user._id);
    if (!existingUser) return res.status(404).json({ message: 'User not found' });

    let programDoc = null;
    const targetProgId = program || academicDetails?.programId || existingUser.program;
    if (targetProgId) {
      programDoc = await Program.findOne({ _id: targetProgId, deleted: { $ne: true } });
    }
    if (!programDoc) {
      programDoc = await Program.findOne({ isDefault: true, deleted: { $ne: true } }) || await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
    }

    const mergedAcademicDetails = {
      ...(existingUser.academicDetails ? (existingUser.academicDetails.toObject ? existingUser.academicDetails.toObject() : existingUser.academicDetails) : {}),
      ...(academicDetails || {}),
      programId: programDoc?._id || undefined,
      programName: programDoc?.name || programDoc?.code || undefined,
    };

    const updateFields = {
      name: name !== undefined ? name : existingUser.name,
      contact: contact !== undefined ? contact : existingUser.contact,
      university: university !== undefined ? university : existingUser.university,
      college: college !== undefined ? college : existingUser.college,
      program: programDoc?._id || undefined,
      academicDetails: mergedAcademicDetails,
    };

    const user = await User.findByIdAndUpdate(
      req.user._id,
      updateFields,
      { new: true, runValidators: true }
    ).select('-password').populate('program', 'name code durationYears');

    // Note: Academic-year changes DO NOT automatically activate new trials or reset existing trials.
    // Preserves existing trial records and prevents unauthorized trial access across years.

    const packages = await UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean();
    const userObj = { ...(user.toObject ? user.toObject() : user), packages };
    userObj.eligibleFreeTrial = await getEligibleTrialModuleForUser(userObj);
    res.json({ user: userObj });
  } catch (err) {
    next(err);
  }
};

export const activateFreeTrial = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const requestedYear = req.body?.year || req.user?.academicDetails?.year;
    const result = await activateUserTrial(userId, requestedYear);

    const packages = await UserPackage.find({ user: userId, status: 'active' }).populate('package').lean();
    res.json({
      message: 'Free trial processed',
      academicYear: result.academicYear,
      programCode: result.programCode,
      alreadyActive: Boolean(result.alreadyActive),
      trialPackages: result.trialPackages,
      packages,
    });
  } catch (err) {
    next(err);
  }
};

export const getFreeTrialStatus = async (req, res, next) => {
  try {
    const status = await getUserFreeTrialStatus(req.user._id);
    res.json(status);
  } catch (err) {
    next(err);
  }
};

export const updateProfilePicture = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'Profile image required' });
    const result = await uploadBufferToR2({
      buffer: req.file.buffer,
      folder: 'avatars',
      mimeType: req.file.mimetype,
      originalName: req.file.originalname,
    });
    const existingUser = await User.findById(req.user._id).select('avatarUrl');
    if (existingUser?.avatarUrl && (existingUser.avatarUrl.includes('blob.medeasebyheal.com') || existingUser.avatarUrl.includes('.r2.dev'))) {
      try {
        await deleteR2Object({ url: existingUser.avatarUrl });
      } catch (delErr) {
        console.warn('Failed to delete previous avatar from R2:', delErr);
      }
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { avatarUrl: result.url },
      { new: true }
    ).select('-password');
    if (!user) return res.status(404).json({ message: 'User not found' });
    const packages = await UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean();
    res.json({ user: { ...user.toObject(), packages } });
  } catch (err) {
    next(err);
  }
};

/**
 * Create super admin. Callable only once per deployment.
 * Requires SUPER_ADMIN_SECRET in env and in request (body.secret or header x-super-admin-secret).
 * After the first admin exists, this endpoint returns 410 Gone.
 */
export const createAdmin = async (req, res, next) => {
  try {
    const existingAdmin = await User.findOne({ role: { $in: ['admin', 'superadmin'] } });
    if (existingAdmin) {
      return res.status(410).json({
        message: 'Super admin already exists. This endpoint can only be used once.',
      });
    }

    const secret = process.env.SUPER_ADMIN_SECRET;
    if (!secret) {
      return res.status(503).json({ message: 'Super admin creation not configured' });
    }
    const provided = req.body.secret || req.headers['x-super-admin-secret'];
    if (provided !== secret) {
      return res.status(403).json({ message: 'Invalid secret' });
    }
    const { name, password, contact } = req.body;
    const email = normalizeEmail(req.body.email);
    if (!contact || String(contact).replace(/\D/g, '').length < 10) return res.status(400).json({ message: 'A valid contact number is required' });
    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ message: 'Email already registered' });
    }
    const user = await User.create({
      name: name || 'Super Admin',
      email,
      password,
      contact: contact || '',
      role: 'superadmin',
      isVerified: true,
    });
    const u = await User.findById(user._id).select('-password');
    res.status(201).json({
      message: 'Super admin created',
      user: u,
    });
  } catch (err) {
    next(err);
  }
};

export const removeTrustedDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    await User.findByIdAndUpdate(req.user._id, {
      $pull: { trustedDevices: { deviceId } }
    });
    // Also invalidate any sessions for this device
    await Session.updateMany({ user: req.user._id, deviceId }, { valid: false });

    res.json({ message: 'Device removed successfully' });
  } catch (err) {
    next(err);
  }
};

export const deleteAccount = async (req, res, next) => {
  try {
    const userId = req.user?._id;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Defensive check: Do not allow deletion of superadmin or dedicated reviewer accounts
    const reviewerEmails = getReviewerEmails();
    const isReviewer = Boolean(
      user.isReviewer === true || reviewerEmails.includes(normalizeEmail(user.email))
    );

    if (user.role === 'superadmin' || isReviewer) {
      return res.status(403).json({
        message: 'This administrative or review account cannot be deleted.'
      });
    }

    // Permanently remove stored user images from Cloudflare R2
    if (user.avatarUrl && (user.avatarUrl.includes('blob.medeasebyheal.com') || user.avatarUrl.includes('.r2.dev'))) {
      try { await deleteR2Object({ url: user.avatarUrl }); } catch (_) { }
    }
    if (Payment?.db?.readyState === 1) {
      try {
        const userPayments = await Payment.find({ user: userId }).select('receiptUrl').lean();
        for (const p of userPayments || []) {
          if (p.receiptUrl && (p.receiptUrl.includes('blob.medeasebyheal.com') || p.receiptUrl.includes('.r2.dev'))) {
            try { await deleteR2Object({ url: p.receiptUrl }); } catch (_) { }
          }
        }
      } catch (_) { }
    }

    // Permanently remove all user-owned data across all collections
    await Promise.all([
      Session.deleteMany({ user: userId }),
      OtpVerification.deleteMany({ email: user.email }),
      PasswordResetToken.deleteMany({ user: userId }),
      PasswordResetOtp.deleteMany({ user: userId }),
      UserPackage.deleteMany({ user: userId }),
      Payment.deleteMany({ user: userId }),
      Bookmark.deleteMany({ user: userId }),
      CompletedTopic.deleteMany({ user: userId }),
      ContentVisit.deleteMany({ user: userId }),
      CustomTest.deleteMany({ user: userId }),
      McqAttempt.deleteMany({ user: userId }),
      OspeAttempt.deleteMany({ user: userId }),
      TopicAttempt.deleteMany({ user: userId }),
      FounderPostRead.deleteMany({ userId: userId }),
      McqReport.deleteMany({ user: userId }),
    ]);

    // Permanently delete user record from database
    await User.deleteOne({ _id: userId });

    res.json({
      success: true,
      message: 'Your account and all associated data have been permanently deleted.'
    });
  } catch (err) {
    next(err);
  }
};

export const testEmail = async (req, res, next) => {
  try {
    const targetEmail = (req.body.email || process.env.GMAIL_USER || 'medeasebyheal@gmail.com').trim();
    const result = await sendEmail({
      to: targetEmail,
      subject: 'MEDEASE – Test Email',
      text: 'This is a test email from MedEase API server to verify email configuration.',
      html: wrapEmailHtml('<p class="greeting">Email Delivery Confirmed</p><p class="body-text">This test confirms your MedEase email service is configured and reachable.</p>')
    });

    const getTransportName = (provider) => {
      if (provider === 'brevo') return 'Brevo API (HTTPS Port 443)';
      if (provider === 'resend') return 'Resend API (HTTPS Port 443)';
      if (provider === 'smtp') return 'SMTP (smtp.gmail.com:465/587)';
      return process.env.RESEND_API_KEY ? 'Resend API (HTTPS Port 443)' : (process.env.BREVO_API_KEY ? 'Brevo API (HTTPS Port 443)' : 'SMTP (smtp.gmail.com:465/587)');
    };

    if (!result.sent) {
      return res.status(500).json({
        success: false,
        message: `Failed to send test email: ${result.error}`,
        provider: result.provider || 'none',
        fallbackTriggered: !!result.fallbackTriggered,
        transport: getTransportName(result.provider),
        hint: 'If on Render Free tier, Render silently blocks ports 25, 465, and 587. Configure RESEND_API_KEY or BREVO_API_KEY in Render environment variables or upgrade instance to allow SMTP egress.'
      });
    }

    return res.json({
      success: true,
      message: `Test email successfully sent to ${targetEmail}`,
      messageId: result.messageId,
      provider: result.provider,
      fallbackTriggered: !!result.fallbackTriggered,
      transport: getTransportName(result.provider)
    });
  } catch (err) {
    next(err);
  }
};

