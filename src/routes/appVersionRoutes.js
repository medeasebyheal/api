import express from 'express';
import {
  getAppVersionPolicy,
  updateAppVersionPolicy,
} from '../controllers/appVersionController.js';
import { auth, requireRole } from '../middleware/auth.js';

const router = express.Router();

/**
 * Public endpoint:
 * GET /api/app-version?platform=android
 * GET /api/app-version?platform=ios
 */
router.get('/', getAppVersionPolicy);

/**
 * Admin endpoint to update policy dynamically:
 * PUT /api/app-version/:platform
 */
router.put('/:platform', auth, requireRole('admin'), updateAppVersionPolicy);

export default router;
