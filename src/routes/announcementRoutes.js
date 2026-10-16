import { Router } from 'express';
import { auth, optionalAuth, requireRole } from '../middleware/auth.js';
import {
  listAnnouncementsAdmin,
  createAnnouncementAdmin,
  updateAnnouncementAdmin,
  toggleAnnouncementAdmin,
  deleteAnnouncementAdmin,
  listMarqueesAdmin,
  saveMarqueeAdmin,
  toggleMarqueeAdmin,
  deleteMarqueeAdmin,
  getActivePopupStudent,
  getActiveMarqueeStudent,
} from '../controllers/announcementController.js';

const router = Router();

// Student-facing endpoints (optional auth so background requests never fail critical authentication)
router.get('/active-popup', optionalAuth, getActivePopupStudent);
router.get('/active-marquee', optionalAuth, getActiveMarqueeStudent);

// Admin-facing endpoints (requires admin role)
router.get('/admin/announcements', auth, requireRole('admin'), listAnnouncementsAdmin);
router.post('/admin/announcements', auth, requireRole('admin'), createAnnouncementAdmin);
router.put('/admin/announcements/:id', auth, requireRole('admin'), updateAnnouncementAdmin);
router.patch('/admin/announcements/:id/toggle', auth, requireRole('admin'), toggleAnnouncementAdmin);
router.delete('/admin/announcements/:id', auth, requireRole('admin'), deleteAnnouncementAdmin);

router.get('/admin/marquee', auth, requireRole('admin'), listMarqueesAdmin);
router.post('/admin/marquee', auth, requireRole('admin'), saveMarqueeAdmin);
router.patch('/admin/marquee/:id/toggle', auth, requireRole('admin'), toggleMarqueeAdmin);
router.delete('/admin/marquee/:id', auth, requireRole('admin'), deleteMarqueeAdmin);

export default router;
