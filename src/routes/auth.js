import { Router } from 'express';
import multer from 'multer';
import { body, validationResult } from 'express-validator';
import { auth } from '../middleware/auth.js';
import { authApiLimiter } from '../middleware/publicRateLimit.js';
import { normalizeEmail } from '../utils/emailNormalizer.js';
import {
  register,
  login,
  me,
  createAdmin,
  verifyOtp,
  updateProfile,
  updateProfilePicture,
  logout,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  pingStreak,
  verifyLogin2FA,
  removeTrustedDevice,
  deleteAccount,
  testEmail,
  refreshToken,
  activateFreeTrial,
  getFreeTrialStatus,
} from '../controllers/authController.js';
import { parseAcademicYear } from '../config/freeTrial.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  next();
};

const validateLogin = (req, res, next) => {
  const rawEmail = req.body?.email;
  const password = req.body?.password;

  if (!rawEmail || (typeof rawEmail === 'string' && !rawEmail.trim())) {
    return res.status(400).json({
      code: 'MISSING_EMAIL',
      message: 'Please enter your email address.',
    });
  }

  const cleanEmail = normalizeEmail(rawEmail);
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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

  req.body.email = cleanEmail;
  next();
};

router.post(
  '/register',
  authApiLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('email')
      .customSanitizer(normalizeEmail)
      .isEmail()
      .withMessage('Valid email required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('academicYear').custom((val, { req }) => {
      const parsed = parseAcademicYear(val ?? req.body?.year ?? req.body?.academicDetails?.year);
      if (!parsed || parsed < 1 || parsed > 5) {
        throw new Error('A valid academic year (First Year to Fifth Year) is required');
      }
      return true;
    }),
  ],
  validate,
  register
);

router.post(
  '/verify-otp',
  authApiLimiter,
  [
    body('email')
      .customSanitizer(normalizeEmail)
      .isEmail()
      .withMessage('Valid email required'),
    body('otp').trim().notEmpty().withMessage('OTP is required'),
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('academicYear').custom((val, { req }) => {
      const parsed = parseAcademicYear(val ?? req.body?.year ?? req.body?.academicDetails?.year);
      if (!parsed || parsed < 1 || parsed > 5) {
        throw new Error('A valid academic year (First Year to Fifth Year) is required');
      }
      return true;
    }),
  ],
  validate,
  verifyOtp
);

router.post(
  '/login',
  authApiLimiter,
  validateLogin,
  login
);

router.post(
  '/verify-login-2fa',
  authApiLimiter,
  [
    body('email').customSanitizer(normalizeEmail).isEmail(),
    body('otp').notEmpty(),
    body('deviceId').custom((val, { req }) => {
      const id = (val && String(val).trim()) || (req.headers?.['x-device-id'] && String(req.headers['x-device-id']).trim());
      if (!id) throw new Error('deviceId is required');
      return true;
    }),
  ],
  validate,
  verifyLogin2FA
);

router.post('/refresh', authApiLimiter, refreshToken);
router.get('/me', auth, me);
router.post('/streak/ping', auth, pingStreak);
router.post('/free-trial/activate', auth, activateFreeTrial);
router.get('/free-trial/status', auth, getFreeTrialStatus);
router.patch('/profile', auth, updateProfile);
router.patch(
  '/profile-picture',
  auth,
  upload.single('avatar'),
  updateProfilePicture
);

router.delete('/trusted-devices/:deviceId', auth, removeTrustedDevice);

router.post('/logout', auth, logout);
router.delete('/delete-account', auth, deleteAccount);
router.post('/delete-account', auth, deleteAccount);
router.delete('/account', auth, deleteAccount);
router.post('/forgot-password', authApiLimiter, [
  body('email').customSanitizer(normalizeEmail).isEmail().withMessage('Valid email required'),
], validate, forgotPassword);

router.post('/verify-reset-otp', authApiLimiter, [
  body('email').customSanitizer(normalizeEmail).isEmail().withMessage('Valid email required'),
  body('otp').trim().matches(/^\d{6}$/).withMessage('6-digit verification code is required'),
], validate, verifyResetOtp);

router.post('/reset-password', [
  body('email').customSanitizer(normalizeEmail).isEmail().withMessage('Valid email required'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body().custom((value) => {
    if (!String(value?.resetToken || '').trim() && !String(value?.token || '').trim()) {
      throw new Error('Reset token is required');
    }
    return true;
  }),
], validate, resetPassword);

router.post(
  '/create-admin',
  [
    body('email').customSanitizer(normalizeEmail).isEmail().withMessage('Valid email required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('name').optional().trim(),
    body('contact').optional().trim(),
    body('secret').optional().trim(),
  ],
  validate,
  createAdmin
);

router.post('/test-email', authApiLimiter, testEmail);
router.get('/test-email', authApiLimiter, testEmail);

export default router;

