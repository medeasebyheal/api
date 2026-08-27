import { Router } from 'express';
import { auth, requireRole } from '../middleware/auth.js';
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
  dismissPopupStudent,
  getActiveMarqueeStudent,
} from '../controllers/announcementController.js';

const router = Router();

// Student-facing endpoints (requires user authentication)
router.get('/active-popup', auth, getActivePopupStudent);
router.post('/:id/dismiss', auth, dismissPopupStudent);
router.get('/active-marquee', auth, getActiveMarqueeStudent);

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
