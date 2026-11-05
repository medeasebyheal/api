import { Router } from 'express';
import multer from 'multer';
import { auth, requireRole } from '../middleware/auth.js';
import { uploadBufferToR2 } from '../config/r2.js';
import { create, list, verify, refund } from '../controllers/paymentController.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.post(
  '/',
  auth,
  requireRole('student'),
  upload.single('receipt'),
  async (req, res, next) => {
    if (!req.file) return res.status(400).json({ message: 'Receipt file required' });
    try {
      const result = await uploadBufferToR2({ buffer: req.file.buffer, folder: 'receipts', mimeType: req.file.mimetype, originalName: req.file.originalname });
      req.file = { url: result.url };
      next();
    } catch (err) {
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
