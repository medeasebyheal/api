import { Router } from 'express';
import multer from 'multer';
import { body, validationResult } from 'express-validator';
import { auth } from '../middleware/auth.js';
import { authApiLimiter } from '../middleware/publicRateLimit.js';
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

router.post(
  '/register',
  authApiLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('academicYear').custom((val, { req }) => {
      const parsed = parseAcademicYear(val ?? req.body?.year ?? req.body?.academicDetails?.year);
      if (!parsed || parsed < 1 || parsed > 5) {
        throw new Error('A valid academic year (First Year to Fifth Year) is required');
      }
      return true;
    }),
    body('programId').optional({ nullable: true }).trim(),
    body('program').optional({ nullable: true }).trim(),
  ],
  validate,
  register
);

router.post(
  '/verify-otp',
  authApiLimiter,
  [
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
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
    body('programId').optional({ nullable: true }).trim(),
    body('program').optional({ nullable: true }).trim(),
  ],
  validate,
  verifyOtp
);

router.post(
  '/login',
  authApiLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  validate,
  login
);

router.post(
  '/verify-login-2fa',
  authApiLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('otp').notEmpty(),
    body('deviceId').notEmpty(),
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
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
], validate, forgotPassword);

router.post('/reset-password', [
  body('token').trim().notEmpty().withMessage('Token is required'),
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
], validate, resetPassword);

router.post(
  '/create-admin',
  [
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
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

