import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { ContentVisit } from '../models/ContentVisit.js';

const router = Router();

// Soft auth helper for analytics: extract user if token present, never fail with 401 or cause logouts
const softAuth = async (req, _res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded?.userId) {
        req.user = await User.findById(decoded.userId).select('-password').lean().catch(() => null);
      }
    }
  } catch (_) {
    // Ignore invalid/expired tokens for non-critical analytics tracking
  }
  next();
};

router.post('/track-visit', softAuth, (req, res, next) => {
  try {
    const { contentType, contentId } = req.body;

    if (!contentType || !contentId) {
      return res.status(400).json({ message: 'contentType and contentId are required' });
    }

    if (!['module', 'subject', 'topic', 'ospe'].includes(contentType)) {
      return res.status(400).json({ message: 'Invalid contentType' });
    }

    if (req.user?._id) {
      // Fire-and-forget analytics write to return response in milliseconds
      ContentVisit.create({
        user: req.user._id,
        contentType,
        contentId,
      }).catch((err) => {
        console.error('Failed to log content visit:', err);
      });
    }

    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
