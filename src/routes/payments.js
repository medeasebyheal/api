import { Router } from 'express';
import multer from 'multer';
import { auth, requireRole } from '../middleware/auth.js';
import { uploadBufferToR2 } from '../config/r2.js';
import { create, list, verify, refund } from '../controllers/paymentController.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const handleReceiptUpload = (req, res, next) => {
  upload.single('receipt')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        const msg = err.code === 'LIMIT_FILE_SIZE'
          ? 'Receipt file size must be under 5MB.'
          : err.message || 'Invalid receipt upload';
        return res.status(400).json({ message: msg, code: err.code });
      }
      return next(err);
    }
    next();
  });
};

router.post(
  '/',
  auth,
  requireRole('student'),
  handleReceiptUpload,
  async (req, res, next) => {
    if (!req.file) return res.status(400).json({ message: 'Receipt file required' });
    try {
      const result = await uploadBufferToR2({ buffer: req.file.buffer, folder: 'receipts', mimeType: req.file.mimetype, originalName: req.file.originalname });
      req.file = { url: result.url };
      next();
    } catch (err) {
      console.error('[Payment Receipt R2 Upload Error]', err?.name, err?.message);
      next(err);
    }
  },
  create
);

router.get('/', auth, list);

router.patch(
  '/:id/verify',
  auth,
  requireRole('superadmin'),
  verify
);

router.patch(
  '/:id/refund',
  auth,
  requireRole('superadmin'),
  refund
);

export default router;
