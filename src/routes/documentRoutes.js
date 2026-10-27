import express from 'express';
import { auth, requireRole } from '../middleware/auth.js';
import {
  createDocument,
  getUploadUrls,
  confirmPages,
  getDocumentPages,
  reorderPages,
  publishDocument,
  updateDocument,
  deleteDocument,
  deletePage,
  handleDevUpload,
  handleDevFile,
} from '../controllers/documentController.js';

const router = express.Router();

// Dev upload & file retrieval (active in dev mode when R2 credentials are not set)
router.put('/dev-upload', express.raw({ type: '*/*', limit: '50mb' }), handleDevUpload);
router.get('/dev-file/:key(*)', handleDevFile);

// 1. Create document in draft state
router.post('/', auth, requireRole('admin'), createDocument);

// 2. Generate batch presigned PUT URLs for bulk page images
router.post('/:id/upload-urls', auth, requireRole('admin'), getUploadUrls);

// 3. Confirm verified uploaded pages
router.post('/:id/confirm-pages', auth, requireRole('admin'), confirmPages);

// 4. Fetch ordered pages for reading (students & admins)
router.get('/:id/pages', auth, getDocumentPages);

// 5. Reorder pages in document
router.put('/:id/reorder-pages', auth, requireRole('admin'), reorderPages);

// 6. Publish document
router.post('/:id/publish', auth, requireRole('admin'), publishDocument);

// 7. Update document metadata
router.put('/:id', auth, requireRole('admin'), updateDocument);

// 8. Delete document and all page images from R2
router.delete('/:id', auth, requireRole('admin'), deleteDocument);

// 9. Delete single page from document
router.delete('/:id/pages/:pageNumber', auth, requireRole('admin'), deletePage);

export default router;
