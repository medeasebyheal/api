import express from 'express';
import { auth, requireRole } from '../middleware/auth.js';
import {
  getFeed,
  getUnreadStatus,
  markAsRead,
  reactToPost,
  getPostById,
  getAdminPosts,
  getAdminPostReactions,
  createAdminPost,
  updateAdminPost,
  togglePublishAdminPost,
  deleteAdminPost,
} from '../controllers/founderPostController.js';

const router = express.Router();

// ─── Student Endpoints ─────────────────────────────────────────
router.get('/feed', auth, getFeed);
router.get('/unread-status', auth, getUnreadStatus);
router.post('/mark-read', auth, markAsRead);
router.post('/posts/:id/react', auth, reactToPost);
router.get('/posts/:id', auth, getPostById);

// ─── Admin Endpoints ───────────────────────────────────────────
router.get('/admin/posts', auth, requireRole('admin'), getAdminPosts);
router.get('/admin/posts/:id/reactions', auth, requireRole('admin'), getAdminPostReactions);
router.post('/admin/posts', auth, requireRole('admin'), createAdminPost);
router.put('/admin/posts/:id', auth, requireRole('admin'), updateAdminPost);
router.patch('/admin/posts/:id/publish', auth, requireRole('admin'), togglePublishAdminPost);
router.delete('/admin/posts/:id', auth, requireRole('admin'), deleteAdminPost);

export default router;
