import express from 'express';
import { auth, requireRole } from '../middleware/auth.js';
import {
  createReport,
  getStudentReports,
  getAdminReports,
  resolveReport,
  rejectReport,
} from '../controllers/mcqReportController.js';

import multer from 'multer';
import { uploadBufferToR2 } from '../config/r2.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1 * 1024 * 1024 }, // 1 MB limit
});

const router = express.Router();

// Upload image route (returns Cloudflare R2 URL)
router.post(
  '/upload-image',
  auth,
  (req, res, next) => {
    upload.single('image')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ message: 'Attached image exceeds maximum allowed limit of 1 MB.' });
        }
        return res.status(400).json({ message: err.message || 'Image upload failed' });
      }
      next();
    });
  },
  async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ message: 'Image file required' });
      const result = await uploadBufferToR2({ buffer: req.file.buffer, folder: 'reports', mimeType: req.file.mimetype, originalName: req.file.originalname });
      res.json({ url: result.url });
    } catch (err) {
      next(err);
    }
  }
);

// Student routes
router.post('/', auth, createReport);
router.get('/student', auth, getStudentReports);

// Admin routes
router.get('/admin', auth, requireRole('admin'), getAdminReports);
router.put('/admin/:reportId/resolve', auth, requireRole('admin'), resolveReport);
router.put('/admin/:reportId/reject', auth, requireRole('admin'), rejectReport);

export default router;
