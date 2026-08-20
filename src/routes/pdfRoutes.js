import express from 'express';
import { auth, requireRole } from '../middleware/auth.js';
import {
  getUploadUrl,
  confirmUpload,
  getViewUrl,
  deletePdf,
} from '../controllers/pdfController.js';

const router = express.Router();

// Generate short-lived presigned PUT URL for direct frontend -> R2 upload
router.post('/upload-url', auth, requireRole('admin'), getUploadUrl);

// Confirm upload after direct R2 upload succeeds (verifies R2 HeadObject)
router.post('/confirm', auth, requireRole('admin'), confirmUpload);

// Generate short-lived presigned GET URL for secure view-only viewing
router.get('/:id/view-url', auth, getViewUrl);

// Delete PDF object from R2 and remove database record
router.delete('/:id', auth, requireRole('admin'), deletePdf);

export default router;
