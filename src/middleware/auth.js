import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { getReviewerEmails } from '../utils/access.js';
import { normalizeEmail } from '../utils/emailNormalizer.js';
import { verifySessionDeviceMatch } from '../utils/device.js';

export const auth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Ensure session is valid (single-device enforcement for students)
    if (!decoded.sid) {
      return res.status(401).json({ message: 'Session identifier missing' });
    }

    // Fetch user and session in parallel using lean queries
    const [user, session] = await Promise.all([
      User.findById(decoded.userId).select('-password').populate('program', 'name code durationYears').lean(),
      Session.findById(decoded.sid).lean().catch(() => null)
    ]);

    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }
    if (user.isBlocked) {
      return res.status(401).json({ message: 'Account blocked' });
    }

    if (!session || !session.valid || String(session.user) !== String(decoded.userId)) {
      return res.status(401).json({ code: 'SESSION_INVALID', message: 'Session invalid' });
    }

    const reviewerEmails = getReviewerEmails();
    const isReviewer = Boolean(user.isReviewer === true || reviewerEmails.includes(normalizeEmail(user.email)));

    if (user.role === 'student' && !isReviewer) {
      const deviceCheck = verifySessionDeviceMatch(req, session, decoded, user);
      if (!deviceCheck.valid) {
        return res.status(401).json({
          code: deviceCheck.code || 'DEVICE_MISMATCH',
          message: deviceCheck.message || 'Device verification required. Please log in again on this device.',
        });
      }

      if (deviceCheck.shouldBindFingerprint && deviceCheck.reqDevice?.deviceFingerprint) {
        Session.updateOne(
          { _id: session._id },
          {
            $set: {
              deviceBound: true,
              deviceFingerprint: deviceCheck.reqDevice.deviceFingerprint,
              deviceMeta: deviceCheck.reqDevice.deviceMeta,
              ...(deviceCheck.reqDevice.deviceName ? { deviceName: deviceCheck.reqDevice.deviceName } : {}),
            },
          }
        ).catch(() => {});
      }
    }
    // Throttle lastSeen writes to once per 5 minutes to reduce DB connection usage
    const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
    const now = Date.now();
    const lastSeen = session.lastSeen ? new Date(session.lastSeen).getTime() : 0;
    if (now - lastSeen > LAST_SEEN_THROTTLE_MS) {
      Session.updateOne({ _id: session._id }, { lastSeen: new Date(now) }).catch(() => {});  // fire-and-forget, don't await
    }
    req.user = user;
    req.session = session;
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    next(err);
  }
};

export const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return next();
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!decoded.userId) return next();
    const user = await User.findById(decoded.userId).select('-password').populate('program', 'name code durationYears').lean();
    if (user && !user.isBlocked) {
      req.user = user;
    }
  } catch (_) {
    // Ignore invalid/expired token on optional auth endpoints
  }
  next();
};

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  const role = req.user.role;
  const allowed = roles.includes(role) || (roles.includes('admin') && role === 'superadmin');
  if (!allowed) {
    return res.status(403).json({ message: 'Access denied' });
  }
  next();
};

export const requireVerified = (req, res, next) => {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  if (!req.user.isVerified) {
    return res.status(403).json({ message: 'Account must be verified to access this resource' });
  }
  next();
};
